internal import CryptoKit
internal import Foundation
internal import NitroModules
internal import PhotosUI
internal import UIKit

// The phone's own photo picker. It runs out of process, so the app never needs the photo library:
// it receives the one chosen image's bytes, and the app takes them and their digest separately.
final class ImagePicker: NSObject, PHPickerViewControllerDelegate {
  // PHPickerViewController holds its delegate weakly, and only one pick may be open at a time.
  private static var open: ImagePicker?
  private static var continuation: CheckedContinuation<PickedImage?, any Error>?

  static func pick() async throws -> PickedImage? {
    try await withCheckedThrowingContinuation { continuation in
      DispatchQueue.main.async {
        guard open == nil, let host = topViewController() else {
          continuation.resume(throwing: AccessError.invalidRequest)
          return
        }
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = 1
        let picker = PHPickerViewController(configuration: configuration)
        let delegate = ImagePicker()
        picker.delegate = delegate
        open = delegate
        self.continuation = continuation
        host.present(picker, animated: true)
      }
    }
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    let continuation = ImagePicker.continuation
    ImagePicker.open = nil
    ImagePicker.continuation = nil
    guard let item = results.first?.itemProvider else {
      continuation?.resume(returning: nil)
      return
    }
    Task {
      do {
        continuation?.resume(returning: try await ImagePicker.read(item))
      } catch {
        continuation?.resume(throwing: error)
      }
    }
  }

  /// Names the chosen image and reports its bytes, hashed and Base64-encoded.
  private static func read(_ item: NSItemProvider) async throws -> PickedImage {
    guard let identifier = item.registeredTypeIdentifiers.first else { throw AccessError.invalidRequest }
    let chosen = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data, any Error>) in
      item.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
        guard let url else {
          continuation.resume(throwing: error ?? AccessError.invalidRequest)
          return
        }
        // The file the picker offers exists only during this callback, so the bytes are read here.
        continuation.resume(with: Result { try Data(contentsOf: url) })
      }
    }
    // A photo the host will not take, HEIC above all, becomes one it will.
    let usable: (String, Data)? = signature(of: chosen).map { ($0, chosen) }
      ?? UIImage(data: chosen).flatMap { picture in
        picture.jpegData(compressionQuality: 0.92).map { ("image/jpeg", $0) }
      }
    guard let (mimeType, bytes) = usable else { throw AccessError.invalidRequest }
    return PickedImage(
      name: named(item.suggestedName, mimeType),
      mimeType: mimeType,
      sha256: digest(bytes),
      sizeBytes: Double(bytes.count),
      data: bytes.base64EncodedString()
    )
  }

  // The same file signatures the host reads from the bytes; a declared type never overrides them.
  private static func signature(of bytes: Data) -> String? {
    let head = Array(bytes.prefix(12))
    func starts(_ prefix: [UInt8], at offset: Int = 0) -> Bool {
      guard head.count >= offset + prefix.count else { return false }
      return Array(head[offset..<(offset + prefix.count)]) == prefix
    }
    if starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) { return "image/png" }
    if starts([0xff, 0xd8, 0xff]) { return "image/jpeg" }
    if starts(Array("GIF87a".utf8)) || starts(Array("GIF89a".utf8)) { return "image/gif" }
    if starts(Array("RIFF".utf8)) && starts(Array("WEBP".utf8), at: 8) { return "image/webp" }
    return nil
  }

  private static func digest(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
  }

  private static func named(_ suggested: String?, _ mimeType: String) -> String {
    let clean = (suggested ?? "").split(whereSeparator: { $0 == "/" || $0 == "\n" }).joined()
    let root = clean.isEmpty ? "photo" : clean
    let suffix = fileExtension(of: mimeType)
    if root.hasSuffix(".\(suffix)") { return root }
    return "\(root).\(suffix)"
  }

  private static func fileExtension(of mimeType: String) -> String {
    switch mimeType {
    case "image/png": return "png"
    case "image/gif": return "gif"
    case "image/webp": return "webp"
    default: return "jpg"
    }
  }

  @MainActor
  private static func topViewController() -> UIViewController? {
    let window = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow }
      .first
    var controller = window?.rootViewController
    while let presented = controller?.presentedViewController { controller = presented }
    return controller
  }
}
