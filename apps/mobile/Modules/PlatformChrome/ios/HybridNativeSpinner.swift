internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridNativeSpinner: HybridNativeSpinnerSpec {
  typealias AllowedChildrenType = Never

  let view = UIActivityIndicatorView(style: .medium)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var measure: ControlMeasure?

  override init() throws {
    try super.init()
    view.startAnimating()
    measure = ControlMeasure(node: layoutNode.ref) { [unowned view] _ in view.intrinsicContentSize }
  }

  var color: Double = 0xFFFF_FFFF {
    didSet {
      guard let rgba = UInt32(exactly: color) else { return }
      view.color = UIColor(rgba: rgba)
    }
  }
}
