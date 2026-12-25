internal import CryptoKit
internal import Foundation
internal import Security

// Pinning limits the issuer to one certificate authority; it never replaces host name verification.
enum PinnedTrust {
  static func fingerprint(of certificate: SecCertificate) -> String {
    let digest = SHA256.hash(data: SecCertificateCopyData(certificate) as Data)
    return digest.map { String(format: "%02X", $0) }.joined(separator: ":")
  }

  static func chain(of trust: SecTrust) -> [SecCertificate] {
    (SecTrustCopyCertificateChain(trust) as? [SecCertificate]) ?? []
  }

  static func presentedAuthority(of trust: SecTrust) -> SecCertificate? {
    chain(of: trust).last
  }

  static func evaluate(_ trust: SecTrust, host: String, fingerprint: String) -> Bool {
    guard let anchor = chain(of: trust).first(where: { self.fingerprint(of: $0) == fingerprint })
    else { return false }
    SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, host as CFString))
    SecTrustSetAnchorCertificates(trust, [anchor] as CFArray)
    SecTrustSetAnchorCertificatesOnly(trust, true)
    return SecTrustEvaluateWithError(trust, nil)
  }
}

// Nitro hands JavaScript `String(describing:)` of a thrown error, so the description carries the kind.
enum AccessError: Error, LocalizedError, CustomStringConvertible {
  case untrusted
  case unreachable
  case noCredential
  case invalidRequest

  var description: String {
    switch self {
    case .untrusted: return "DeviceAccess:untrusted"
    case .unreachable: return "DeviceAccess:unreachable"
    case .noCredential: return "DeviceAccess:no-credential"
    case .invalidRequest: return "DeviceAccess:invalid-request"
    }
  }

  var errorDescription: String? { description }
}

final class PinnedTaskDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  private let fingerprint: String?
  private let lock = NSLock()
  private var refused = false
  private var presented: String?

  init(fingerprint: String?) {
    self.fingerprint = fingerprint
  }

  var refusedTrust: Bool { lock.withLock { refused } }
  var presentedFingerprint: String? { lock.withLock { presented } }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      let trust = challenge.protectionSpace.serverTrust
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    guard let fingerprint else {
      let authority = PinnedTrust.presentedAuthority(of: trust).map(PinnedTrust.fingerprint(of:))
      lock.withLock { presented = authority }
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    if PinnedTrust.evaluate(trust, host: challenge.protectionSpace.host, fingerprint: fingerprint) {
      completionHandler(.useCredential, URLCredential(trust: trust))
    } else {
      lock.withLock { refused = true }
      completionHandler(.cancelAuthenticationChallenge, nil)
    }
  }
}

struct PinnedReply {
  let status: Int
  let body: Data
  let etag: String?
}

enum PinnedTransport {
  private static let timeout: TimeInterval = 15
  private static let lock = NSLock()
  nonisolated(unsafe) private static var kept: (fingerprint: String, session: URLSession)?

  private static func newSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = timeout
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    return URLSession(configuration: configuration)
  }

  // A session keeps its connections open between requests, and each was checked against this one fingerprint.
  // A replaced session is only let go: a request that just took it may still start on it.
  private static func keptSession(for fingerprint: String) -> URLSession {
    lock.withLock {
      if let kept, kept.fingerprint == fingerprint { return kept.session }
      let session = newSession()
      kept = (fingerprint, session)
      return session
    }
  }

  static func presentedFingerprint(origin: String) async throws -> String {
    guard let url = URL(string: origin), url.scheme == "https" else { throw AccessError.invalidRequest }
    let trust = PinnedTaskDelegate(fingerprint: nil)
    let session = newSession()
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: url)
    request.httpMethod = "HEAD"
    _ = try? await session.data(for: request, delegate: trust)
    guard let fingerprint = trust.presentedFingerprint else { throw AccessError.unreachable }
    return fingerprint
  }

  static func send(
    origin: String,
    fingerprint: String,
    method: String,
    path: String,
    headers: [String: String],
    body: Data?
  ) async throws -> PinnedReply {
    guard let base = URL(string: origin), base.scheme == "https", path.hasPrefix("/"),
      let url = URL(string: origin + path), url.host == base.host, url.port == base.port
    else { throw AccessError.invalidRequest }
    // The platform repeats a read that meets a kept connection the server has just closed.
    // A write must not be sent twice, so it opens its own.
    let reads = method == "GET"
    let session = reads ? keptSession(for: fingerprint) : newSession()
    defer { if !reads { session.finishTasksAndInvalidate() } }
    let trust = PinnedTaskDelegate(fingerprint: fingerprint)
    var request = URLRequest(url: url)
    request.httpMethod = method
    for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
    request.httpBody = body
    do {
      let (data, response) = try await session.data(for: request, delegate: trust)
      guard let http = response as? HTTPURLResponse else { throw AccessError.unreachable }
      return PinnedReply(status: http.statusCode, body: data, etag: http.value(forHTTPHeaderField: "etag"))
    } catch let error as AccessError {
      throw error
    } catch {
      throw trust.refusedTrust ? AccessError.untrusted : AccessError.unreachable
    }
  }
}
