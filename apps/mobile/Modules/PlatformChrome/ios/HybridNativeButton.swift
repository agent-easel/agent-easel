internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

// UIKit's own buttons: Liquid Glass from iOS 26, and the filled and gray system styles before it.
final class HybridNativeButton: HybridNativeButtonSpec {
  typealias AllowedChildrenType = Never

  private static let largeHeight: CGFloat = 52

  let view = UIButton(configuration: .plain())
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let kind: ButtonKind
  private var measure: ControlMeasure?
  private var needsUpdate = true

  init(kind: ButtonKind) throws {
    self.kind = kind
    try super.init()
    view.addAction(UIAction { [weak self] _ in self?.press() }, for: .primaryActionTriggered)
    view.showsMenuAsPrimaryAction = kind == .menu
    measure = ControlMeasure(node: layoutNode.ref) { [unowned self] available in size(fitting: available) }
  }

  var label = "" {
    didSet { needsUpdate = true }
  }

  var sfSymbol: String? {
    didSet { needsUpdate = true }
  }

  var icon: (any HybridImageLoaderSpec)?

  var iconTrailing = false {
    didSet { needsUpdate = true }
  }

  var tintColor: Double? {
    didSet { needsUpdate = true }
  }

  var enabled = true {
    didSet { view.isEnabled = enabled }
  }

  var selected = false {
    didSet { needsUpdate = true }
  }

  var options: [ButtonOption] = [] {
    didSet { needsUpdate = true }
  }

  var selectedOption: String? {
    didSet { needsUpdate = true }
  }

  var onPress: (any Callback<(), Void>)?
  var onOption: (any Callback<String, Void>)?

  func afterUpdate() throws {
    guard needsUpdate else { return }
    needsUpdate = false
    let tint = tintColor.flatMap { UInt32(exactly: $0) }.map { UIColor(rgba: $0) }
    var configuration = style(tint: tint)
    if kind == .icon {
      view.accessibilityLabel = label
    } else {
      configuration.attributedTitle = AttributedString(label, attributes: AttributeContainer([.font: font]))
      configuration.titleLineBreakMode = .byTruncatingTail
    }
    configuration.image = sfSymbol.flatMap { UIImage(systemName: $0) }
    configuration.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(font: font)
    configuration.imagePlacement = iconTrailing ? .trailing : .leading
    configuration.imagePadding = 8
    view.configuration = configuration
    view.tintColor = tint
    if kind == .chip { view.accessibilityTraits = selected ? [.button, .selected] : .button }
    if kind == .menu { view.menu = optionsMenu() }
    measure?.contentChanged()
  }

  private var font: UIFont {
    switch kind {
    case .primary, .secondary, .floating: return .systemFont(ofSize: 17, weight: .semibold)
    case .icon: return .systemFont(ofSize: 16, weight: .medium)
    case .small, .plain, .menu: return .systemFont(ofSize: 15, weight: .semibold)
    case .chip: return .systemFont(ofSize: 14, weight: .medium)
    }
  }

  private func style(tint: UIColor?) -> UIButton.Configuration {
    switch kind {
    case .primary, .floating:
      return prominent()
    case .secondary:
      var configuration: UIButton.Configuration
      if #available(iOS 26, *) { configuration = .glass() } else { configuration = .gray() }
      configuration.cornerStyle = .capsule
      configuration.baseForegroundColor = .label
      return configuration
    case .small:
      return quiet(insets: NSDirectionalEdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
    case .chip:
      let insets = NSDirectionalEdgeInsets(top: 9, leading: 14, bottom: 9, trailing: 14)
      guard selected else { return quiet(insets: insets) }
      var configuration = prominent()
      configuration.contentInsets = insets
      return configuration
    case .plain:
      return text(color: tint, insets: NSDirectionalEdgeInsets(top: 10, leading: 0, bottom: 10, trailing: 0))
    case .icon:
      return text(color: tint, insets: NSDirectionalEdgeInsets(top: 10, leading: 10, bottom: 10, trailing: 10))
    case .menu:
      var configuration = text(color: tint, insets: NSDirectionalEdgeInsets(top: 12, leading: 0, bottom: 12, trailing: 0))
      configuration.indicator = .popup
      return configuration
    }
  }

  private func prominent() -> UIButton.Configuration {
    var configuration: UIButton.Configuration
    if #available(iOS 26, *) { configuration = .prominentGlass() } else { configuration = .filled() }
    configuration.cornerStyle = .capsule
    configuration.baseForegroundColor = .white
    return configuration
  }

  private func quiet(insets: NSDirectionalEdgeInsets) -> UIButton.Configuration {
    var configuration = UIButton.Configuration.gray()
    configuration.cornerStyle = .capsule
    configuration.baseForegroundColor = .label
    configuration.contentInsets = insets
    return configuration
  }

  private func text(color: UIColor?, insets: NSDirectionalEdgeInsets) -> UIButton.Configuration {
    var configuration = UIButton.Configuration.plain()
    configuration.baseForegroundColor = color ?? .label
    configuration.contentInsets = insets
    return configuration
  }

  private func optionsMenu() -> UIMenu {
    UIMenu(
      options: .singleSelection,
      children: options.map { option in
        UIAction(title: option.label, state: option.id == selectedOption ? .on : .off) { [weak self] _ in
          self?.choose(option.id)
        }
      }
    )
  }

  private func size(fitting available: CGSize) -> CGSize {
    let fitted = view.sizeThatFits(available)
    switch kind {
    case .primary, .secondary, .floating:
      return CGSize(width: fitted.width, height: max(fitted.height, Self.largeHeight))
    default:
      return fitted
    }
  }

  private func press() {
    guard kind != .menu, let onPress else { return }
    do {
      try onPress.callSync()
    } catch {
      UIErrorHandler.report(error)
    }
  }

  private func choose(_ id: String) {
    guard let onOption else { return }
    do {
      try onOption.callSync(id)
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
