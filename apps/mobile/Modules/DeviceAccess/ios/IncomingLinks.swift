internal import Foundation
internal import NitroModules

public enum IncomingLinks {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var pending: String?
  nonisolated(unsafe) private static var listener: (any Callback<(String), Void>)?

  public static func receive(_ link: String) {
    guard link.lowercased().hasPrefix("agenteasel:") else { return }
    let current: (any Callback<(String), Void>)? = lock.withLock {
      if listener == nil { pending = link }
      return listener
    }
    current?.callAndForget(link)
  }

  static func take() -> String? {
    lock.withLock {
      defer { pending = nil }
      return pending
    }
  }

  static func listen(_ callback: (any Callback<(String), Void>)?) {
    lock.withLock { listener = callback }
  }
}
