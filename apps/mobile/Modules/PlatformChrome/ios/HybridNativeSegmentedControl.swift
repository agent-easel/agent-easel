internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridNativeSegmentedControl: HybridNativeSegmentedControlSpec {
  typealias AllowedChildrenType = Never

  let view = UISegmentedControl(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var applying = false

  override init() throws {
    try super.init()
    view.selectedSegmentTintColor = UIColor(white: 1, alpha: 0.18)
    view.setTitleTextAttributes([.foregroundColor: UIColor.white], for: .selected)
    view.setTitleTextAttributes(
      [.foregroundColor: UIColor(white: 1, alpha: 0.55)],
      for: .normal,
    )
    view.addTarget(self, action: #selector(changed), for: .valueChanged)
    view.accessibilityIdentifier = "library-segmented"
  }

  var segments: [SegmentOption] = [] {
    didSet { rebuild() }
  }

  var selectedId: String = "" {
    didSet {
      if applying { return }
      select(selectedId)
    }
  }

  var onSelect: (any Callback<String, Void>)?

  func setFrame(frame: Frame) throws {
    view.bounds.size = CGSize(width: frame.width, height: frame.height)
    view.center = CGPoint(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
  }

  private func rebuild() {
    applying = true
    view.removeAllSegments()
    for (index, segment) in segments.enumerated() {
      view.insertSegment(withTitle: segment.label, at: index, animated: false)
    }
    select(selectedId)
    applying = false
  }

  private func select(_ id: String) {
    guard let index = segments.firstIndex(where: { $0.id == id }) else { return }
    if view.selectedSegmentIndex != index { view.selectedSegmentIndex = index }
  }

  @objc private func changed() {
    let index = view.selectedSegmentIndex
    guard index >= 0, index < segments.count else { return }
    let id = segments[index].id
    applying = true
    selectedId = id
    applying = false
    onSelect?.callAndForget(id)
  }
}
