internal import Foundation
internal import NitroModules
internal import UIKit

// The credential only moves between the TLS session and the Keychain; JavaScript never receives it.
final class HybridDeviceAccess: HybridDeviceAccessSpec {
  private static let localValues = UserDefaults(suiteName: "app.agenteasel.mobile.local") ?? .standard

  static var deviceLabel: String {
    UIDevice.current.name
  }

  static func presentedFingerprint(origin: String) throws -> any Promise<String> {
    .async { try await PinnedTransport.presentedFingerprint(origin: origin) }
  }

  static func send(request: PinnedRequest) throws -> any Promise<PinnedResponse> {
    .async { try await exchange(request) }
  }

  // The same exchange carrying an image as its bytes, copied while JavaScript still holds them.
  static func sendBinary(request: PinnedRequest, body: ArrayBuffer?) throws -> any Promise<PinnedBytesResponse> {
    let sent = body?.toData(copyIfNeeded: true)
    return .async {
      // Only a JSON answer carries a credential, so the bytes path never captures one.
      guard request.credential != .capture else { throw AccessError.invalidRequest }
      let reply = try await deliver(request, body: sent)
      return PinnedBytesResponse(status: Double(reply.status), body: try ArrayBuffer.copy(data: reply.body))
    }
  }

  static func pickImage() throws -> any Promise<PickedImage?> {
    .async { try await ImagePicker.pick() }
  }

  static func stored() throws -> any Promise<StoredConnection?> {
    .async {
      ConnectionStore.read().map {
        StoredConnection(origins: $0.origins, fingerprint: $0.fingerprint, record: $0.record)
      }
    }
  }

  static func updateRecord(record: String) throws -> any Promise<Bool> {
    .async { try ConnectionStore.updateRecord(record) }
  }

  static func forget() throws -> any Promise<Void> {
    .async { ConnectionStore.forget() }
  }

  // Phone-local view state, kept apart from the pairing store. A reinstall clears it with the app container.
  static func readLocal(key: String) throws -> String? {
    localValues.string(forKey: key)
  }

  static func writeLocal(key: String, value: String) throws {
    localValues.set(value, forKey: key)
  }

  static func readOffline(key: String) throws -> any Promise<String?> {
    .async { OfflineFiles.read(key) }
  }

  static func writeOffline(key: String, value: String) throws -> any Promise<Void> {
    .async { try OfflineFiles.write(key, value) }
  }

  // Copying is the phone's own pasteboard, so the Run's text never leaves the device.
  static func copyText(text: String) throws {
    UIPasteboard.general.string = text
  }

  static func copiedText() throws -> String? {
    UIPasteboard.general.string
  }

  static func takeLink() throws -> String? {
    IncomingLinks.take()
  }

  static func setLinkListener(listener: (any Callback<(String), Void>)?) throws {
    IncomingLinks.listen(listener)
  }

  private static func exchange(_ request: PinnedRequest) async throws -> PinnedResponse {
    let reply = try await deliver(request, body: request.body?.data(using: .utf8))
    guard request.credential == .capture, reply.status == 201 else {
      return PinnedResponse(
        status: Double(reply.status),
        body: String(decoding: reply.body, as: UTF8.self),
        etag: reply.etag
      )
    }
    return PinnedResponse(status: Double(reply.status), body: try capture(reply.body, from: request), etag: nil)
  }

  private static func deliver(
    _ request: PinnedRequest,
    body: Data?
  ) async throws -> PinnedReply {
    var headers = request.headers.filter { $0.key.lowercased() != "authorization" }
    if request.credential == .attach {
      guard let secret = ConnectionStore.read(), secret.fingerprint == request.fingerprint,
        secret.origins.contains(request.origin)
      else { throw AccessError.noCredential }
      headers["Authorization"] = "Bearer \(secret.credential)"
    }
    return try await PinnedTransport.send(
      origin: request.origin,
      fingerprint: request.fingerprint,
      method: request.method,
      path: request.path,
      headers: headers,
      body: body
    )
  }

  private static func capture(_ body: Data, from request: PinnedRequest) throws -> String {
    guard var grant = try JSONSerialization.jsonObject(with: body) as? [String: Any],
      var value = grant["value"] as? [String: Any],
      let credential = value["credential"] as? String, !credential.isEmpty,
      let origins = request.storeOrigins, origins.contains(request.origin),
      let record = request.storeRecord
    else { throw AccessError.noCredential }
    try ConnectionStore.write(
      StoredSecret(origins: origins, fingerprint: request.fingerprint, record: record, credential: credential)
    )
    value["credential"] = ""
    grant["value"] = value
    return String(decoding: try JSONSerialization.data(withJSONObject: grant), as: UTF8.self)
  }
}
