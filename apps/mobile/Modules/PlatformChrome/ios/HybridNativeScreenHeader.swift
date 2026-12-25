internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

// Configures the native UINavigationBar of the stack screen that contains this view.
// The bar, its title, its items and its search field stay UIKit's own, so iOS 26 renders them as Liquid Glass.
final class HybridNativeScreenHeader: HybridNativeScreenHeaderSpec {
  typealias AllowedChildrenType = Never

  let view = ScreenAnchorView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private weak var configuredScreen: UIViewController?
  private var needsUpdate = true
  private let searchUpdates = SearchUpdates()

  override init() throws {
    try super.init()
    view.onHierarchyChange = { [weak self] in self?.applyToScreen() }
    searchUpdates.onQuery = { [weak self] query in self?.report(query, to: self?.onSearch) }
  }

  var title = "" {
    didSet { needsUpdate = true }
  }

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

  var searchPlaceholder: String? {
    didSet { needsUpdate = true }
  }

  var onAction: (any Callback<String, Void>)?
  var onSearch: (any Callback<String, Void>)?

  func afterUpdate() throws {
    applyToScreen()
  }

  private func applyToScreen() {
    guard let screen = view.stackScreenController else { return }
    if screen === configuredScreen && !needsUpdate { return }
    configuredScreen = screen
    needsUpdate = false
    let item = screen.navigationItem
    item.title = title
    item.largeTitleDisplayMode = largeTitle ? .always : .never
    if largeTitle {
      screen.navigationController?.navigationBar.prefersLargeTitles = true
      // UIKit only finds a scroll view that is the screen's first subview, and this header comes before it.
      // Without one, the large title stays over the rows instead of collapsing into the bar.
      screen.setContentScrollView(screen.view.nearestScrollView, for: .top)
    }
    item.rightBarButtonItems = actions.reversed().map(barButtonItem)
    item.leftBarButtonItem = navigation.map(barButtonItem)
    applySearch(to: screen)
  }

  private func applySearch(to screen: UIViewController) {
    guard let searchPlaceholder else {
      screen.navigationItem.searchController = nil
      return
    }
    let search = screen.navigationItem.searchController ?? UISearchController(searchResultsController: nil)
    search.obscuresBackgroundDuringPresentation = false
    search.searchResultsUpdater = searchUpdates
    search.searchBar.placeholder = searchPlaceholder
    search.searchBar.autocapitalizationType = .none
    screen.navigationItem.searchController = search
    screen.navigationItem.hidesSearchBarWhenScrolling = false
    // The field belongs to this screen, so it does not stay over a Run opened from the results.
    screen.definesPresentationContext = true
  }

  private func barButtonItem(for action: HeaderAction) -> UIBarButtonItem {
    let button = makeButton(for: action)
    button.accessibilityLabel = action.label
    button.accessibilityIdentifier = action.id
    button.isEnabled = action.enabled ?? true
    if let color = action.tintColor ?? tintColor, let rgba = UInt32(exactly: color) {
      button.tintColor = UIColor(rgba: rgba)
    }
    return button
  }

  private func makeButton(for action: HeaderAction) -> UIBarButtonItem {
    let id = action.id
    let image = action.sfSymbol.flatMap { UIImage(systemName: $0) }
    if let menu = action.menu {
      return UIBarButtonItem(title: image == nil ? action.label : nil, image: image, menu: menuOf(menu))
    }
    let press = UIAction(title: action.label, image: image) { [weak self] _ in
      self?.report(id, to: self?.onAction)
    }
    switch action.role {
    case .close:
      return UIBarButtonItem(systemItem: .close, primaryAction: press)
    case .confirm:
      if #available(iOS 26, *) { return UIBarButtonItem(systemItem: .done, primaryAction: press) }
      let button = UIBarButtonItem(primaryAction: press)
      button.style = .done
      return button
    case .back, nil:
      let button = UIBarButtonItem(primaryAction: press)
      if image != nil { button.title = nil }
      return button
    }
  }

  private func menuOf(_ items: [HeaderMenuItem]) -> UIMenu {
    UIMenu(
      children: items.map { item in
        UIAction(
          title: item.label,
          image: item.sfSymbol.flatMap { UIImage(systemName: $0) },
          attributes: item.enabled == false ? .disabled : []
        ) { [weak self] _ in self?.report(item.id, to: self?.onAction) }
      }
    )
  }

  private func report(_ value: String, to callback: (any Callback<String, Void>)?) {
    guard let callback else { return }
    do {
      try callback.callSync(value)
    } catch {
      UIErrorHandler.report(error)
    }
  }
}

private extension UIView {
  var nearestScrollView: UIScrollView? {
    var level = subviews
    while !level.isEmpty {
      if let found = level.lazy.compactMap({ $0 as? UIScrollView }).first { return found }
      level = level.flatMap(\.subviews)
    }
    return nil
  }
}

private final class SearchUpdates: NSObject, UISearchResultsUpdating {
  var onQuery: ((String) -> Void)?
  private var query = ""

  func updateSearchResults(for searchController: UISearchController) {
    let next = searchController.searchBar.text ?? ""
    guard next != query else { return }
    query = next
    onQuery?(next)
  }
}
