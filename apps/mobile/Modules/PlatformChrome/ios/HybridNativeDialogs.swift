internal import NitroModules
internal import UIKit

final class HybridNativeDialogs: HybridNativeDialogsSpec {
  static func confirm(confirmation: Confirmation) throws -> any Promise<Bool> {
    .async { await ask(confirmation) }
  }

  @MainActor
  private static func ask(_ confirmation: Confirmation) async -> Bool {
    guard let host = topViewController() else { return false }
    return await withCheckedContinuation { continuation in
      let alert = UIAlertController(
        title: confirmation.title,
        message: confirmation.message,
        preferredStyle: .alert
      )
      alert.addAction(
        UIAlertAction(title: confirmation.cancelLabel, style: .cancel) { _ in continuation.resume(returning: false) }
      )
      alert.addAction(
        UIAlertAction(title: confirmation.confirmLabel, style: .destructive) { _ in continuation.resume(returning: true) }
      )
      host.present(alert, animated: true)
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
