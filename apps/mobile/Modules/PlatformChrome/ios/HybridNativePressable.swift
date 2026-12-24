internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

// A plain view rather than a UIControl, so a scroll view still takes over a touch that starts on the row.
final class PressableUIView: UIView {
  private static let highlightColor = UIColor(white: 1, alpha: 0.07)
  private static let releaseDuration = 0.3

  var onPress: (() -> Void)?
  private let highlight = CALayer()
  private var isPressed = false {
    didSet {
      guard isPressed != oldValue else { return }
      CATransaction.begin()
      CATransaction.setAnimationDuration(isPressed ? 0 : Self.releaseDuration)
      highlight.opacity = isPressed ? 1 : 0
      CATransaction.commit()
    }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    highlight.backgroundColor = Self.highlightColor.cgColor
    highlight.opacity = 0
    layer.insertSublayer(highlight, at: 0)
    isAccessibilityElement = true
    accessibilityTraits = .button
  }

  required init?(coder: NSCoder) {
    fatalError("PressableUIView is created in code.")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    highlight.frame = bounds
    CATransaction.commit()
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    isPressed = true
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard let touch = touches.first else { return }
    isPressed = bounds.contains(touch.location(in: self))
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    let completed = isPressed
    isPressed = false
    if completed { onPress?() }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    isPressed = false
  }

  // The row reads as one button with everything written in it.
  override var accessibilityLabel: String? {
    get { Self.labels(in: self).joined(separator: ", ") }
    set {}
  }

  override func accessibilityActivate() -> Bool {
    onPress?()
    return onPress != nil
  }

  private static func labels(in view: UIView) -> [String] {
    view.subviews.flatMap { subview -> [String] in
      if subview.isHidden { return [] }
      if subview.isAccessibilityElement { return [subview.accessibilityLabel].compactMap { $0 }.filter { !$0.isEmpty } }
      return labels(in: subview)
    }
  }
}

final class HybridNativePressable: HybridNativePressableSpec {
  typealias AllowedChildrenType = any View

  let view = PressableUIView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    try super.init()
    view.onPress = { [weak self] in self?.press() }
  }

  var onPress: (any Callback<(), Void>)?

  private func press() {
    guard let onPress else { return }
    do {
      try onPress.callSync()
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
