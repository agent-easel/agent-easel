internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

// Configures the native UINavigationBar of the stack screen that contains this view.
// The bar, its large title and its bar button items stay UIKit's own, so iOS 26 renders them as Liquid Glass.
final class HybridNativeScreenHeader: HybridNativeScreenHeaderSpec {
  typealias AllowedChildrenType = Never

  let view = ScreenAnchorView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private weak var configuredScreen: UIViewController?
  private var needsUpdate = true

  override init() throws {
    try super.init()
    view.onHierarchyChange = { [weak self] in self?.applyToScreen() }
  }

  var title = ""

  var largeTitle = false {
    didSet { needsUpdate = true }
  }

  var tintColor: Double? {
    didSet { needsUpdate = true }
  }

  var actions: [HeaderAction] = [] {
    didSet { needsUpdate = true }
  }

  var navigation: HeaderAction? {
    didSet { needsUpdate = true }
  }

  var onAction: (any Callback<String, Void>)?

  func afterUpdate() throws {
    applyToScreen()
  }

  private func applyToScreen() {
    guard let screen = view.stackScreenController else { return }
    if screen === configuredScreen && !needsUpdate { return }
    configuredScreen = screen
    needsUpdate = false
    let item = screen.navigationItem
    item.largeTitleDisplayMode = largeTitle ? .always : .never
    if largeTitle {
      screen.navigationController?.navigationBar.prefersLargeTitles = true
    }
    item.rightBarButtonItems = actions.reversed().map(barButtonItem)
    item.leftBarButtonItem = navigation.map(barButtonItem)
  }

  private func barButtonItem(for action: HeaderAction) -> UIBarButtonItem {
    let id = action.id
    let image = action.sfSymbol.flatMap { UIImage(systemName: $0) }
    let press = UIAction(title: action.label, image: image) { [weak self] _ in
      self?.press(id)
    }
    let button = UIBarButtonItem(primaryAction: press)
    if image != nil { button.title = nil }
    button.accessibilityLabel = action.label
    button.accessibilityIdentifier = id
    button.isEnabled = action.enabled ?? true
    if let color = action.tintColor ?? tintColor, let rgba = UInt32(exactly: color) {
      button.tintColor = UIColor(rgba: rgba)
    }
    return button
  }

  private func press(_ id: String) {
    guard let onAction else { return }
    do {
      try onAction.callSync(id)
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
