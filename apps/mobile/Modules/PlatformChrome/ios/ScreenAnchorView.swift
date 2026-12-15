internal import UIKit

final class ScreenAnchorView: UIView {
  var onHierarchyChange: (() -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
  }

  required init?(coder: NSCoder) {
    fatalError("ScreenAnchorView is created in code.")
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    onHierarchyChange?()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    onHierarchyChange?()
  }

  var owningController: UIViewController? {
    var responder: UIResponder? = self
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }

  var stackScreenController: UIViewController? {
    var controller = owningController
    while let current = controller {
      if current.parent is UINavigationController { return current }
      controller = current.parent
    }
    return nil
  }
}
