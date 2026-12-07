internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

// A rounded rectangle stroked with a dash pattern, which the style system has no stroke for.
// It is a shape layer rather than a drawn view, so nothing fills the area it sits on top of.
final class DashedBorderUIView: UIView {
  override class var layerClass: AnyClass { CAShapeLayer.self }

  var strokeColor: UIColor = .white {
    didSet { apply() }
  }
  var strokeWidth: CGFloat = 1 {
    didSet { apply() }
  }
  var strokeRadius: CGFloat = 8 {
    didSet { apply() }
  }
  var pattern: [CGFloat] = [6, 4] {
    didSet { apply() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    apply()
  }

  private func apply() {
    guard let shape = layer as? CAShapeLayer else { return }
    let box = bounds.insetBy(dx: strokeWidth / 2, dy: strokeWidth / 2)
    shape.fillColor = UIColor.clear.cgColor
    shape.strokeColor = strokeColor.cgColor
    shape.lineWidth = strokeWidth
    shape.lineDashPattern = pattern.map { NSNumber(value: Double($0)) }
    shape.path = box.width > 0 && box.height > 0
      ? UIBezierPath(
        roundedRect: box,
        cornerRadius: min(strokeRadius, box.width / 2, box.height / 2)
      ).cgPath
      : nil
  }
}

final class HybridNativeDashedBorder: HybridNativeDashedBorderSpec {
  typealias AllowedChildrenType = Never

  let view = DashedBorderUIView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    try super.init()
    view.isUserInteractionEnabled = false
  }

  var color: Double = 0x2727_2AFF {
    didSet { repaint() }
  }

  var strokeWidth: Double = 1 {
    didSet { repaint() }
  }

  var strokeRadius: Double = 8 {
    didSet { repaint() }
  }

  var dashLength: Double = 6 {
    didSet { repaint() }
  }

  var gapLength: Double = 4 {
    didSet { repaint() }
  }

  func setFrame(frame: Frame) throws {
    view.bounds.size = CGSize(width: frame.width, height: frame.height)
    view.center = CGPoint(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
    view.setNeedsLayout()
  }

  private func repaint() {
    if let rgba = UInt32(exactly: color) { view.strokeColor = UIColor(rgba: rgba) }
    view.strokeWidth = CGFloat(max(strokeWidth, 0))
    view.strokeRadius = CGFloat(max(strokeRadius, 0))
    view.pattern = [CGFloat(max(dashLength, 1)), CGFloat(max(gapLength, 1))]
  }
}
