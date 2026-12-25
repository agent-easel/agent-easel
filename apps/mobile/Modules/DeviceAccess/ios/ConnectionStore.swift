internal import Foundation
internal import Security

struct StoredSecret: Codable {
  var origins: [String]
  var fingerprint: String
  var record: String
  var credential: String
}

// The Keychain survives reinstalling the app, so a connection left by an earlier installation is removed.
enum ConnectionStore {
  private static let service = "app.agenteasel.mobile.server-access"
  private static let account = "connection"
  private static let installationMarker = "app.agenteasel.mobile.server-access.installed"
  private static let lock = NSLock()
  // Every request reads the connection, so it stays in memory. Only a found one does: the Keychain
  // also answers nothing before the phone's first unlock.
  nonisolated(unsafe) private static var held: StoredSecret?

  private static var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
  }

  private static func ensureInstallation() {
    let defaults = UserDefaults.standard
    if defaults.bool(forKey: installationMarker) { return }
    SecItemDelete(query as CFDictionary)
    defaults.set(true, forKey: installationMarker)
  }

  private static func readUnlocked() -> StoredSecret? {
    if let held { return held }
    ensureInstallation()
    var lookup = query
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    guard SecItemCopyMatching(lookup as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data
    else { return nil }
    held = try? JSONDecoder().decode(StoredSecret.self, from: data)
    return held
  }

  private static func writeUnlocked(_ secret: StoredSecret) throws {
    ensureInstallation()
    let data = try JSONEncoder().encode(secret)
    held = nil
    SecItemDelete(query as CFDictionary)
    var item = query
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else { throw AccessError.noCredential }
    held = secret
  }

  static func read() -> StoredSecret? {
    lock.withLock { readUnlocked() }
  }

  static func write(_ secret: StoredSecret) throws {
    try lock.withLock { try writeUnlocked(secret) }
  }

  static func updateRecord(_ record: String) throws -> Bool {
    try lock.withLock {
      guard var secret = readUnlocked() else { return false }
      secret.record = record
      try writeUnlocked(secret)
      return true
    }
  }

  static func forget() {
    lock.withLock {
      ensureInstallation()
      held = nil
      _ = SecItemDelete(query as CFDictionary)
    }
  }
}
