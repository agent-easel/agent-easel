internal import Foundation

// What the phone last read from its server, one file per entry. It can be read again, so backups leave it out.
enum OfflineFiles {
  private static let directory: URL? = {
    guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    else { return nil }
    var directory = support.appendingPathComponent("offline", isDirectory: true)
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? directory.setResourceValues(values)
    return directory
  }()

  private static func file(_ key: String) -> URL? {
    key.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
      .flatMap { directory?.appendingPathComponent($0, isDirectory: false) }
  }

  static func read(_ key: String) -> String? {
    file(key).flatMap { try? String(contentsOf: $0, encoding: .utf8) }
  }

  // An empty value removes the entry.
  static func write(_ key: String, _ value: String) throws {
    guard let file = file(key) else { throw AccessError.invalidRequest }
    if value.isEmpty {
      if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
      return
    }
    try Data(value.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
}
