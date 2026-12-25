internal import NitroLayout
internal import UIKit

/// Lets a UIKit control size its layout node, which the renderer offers only to its own text views.
final class ControlMeasure {
  private let node: NLNodeRef
  private let fit: (CGSize) -> CGSize

  init(node: NLNodeRef, fit: @escaping (CGSize) -> CGSize) {
    self.node = node
    self.fit = fit
    let pointer = Unmanaged.passUnretained(self).toOpaque()
    NLSetMeasureCallback(node, pointer) { pointer, width, widthMode, height, heightMode in
      guard let pointer else { return NLSize(width: 0, height: 0) }
      let measure = Unmanaged<ControlMeasure>.fromOpaque(pointer).takeUnretainedValue()
      let available = CGSize(
        width: widthMode == NLMeasureUndefined ? CGFloat.greatestFiniteMagnitude : CGFloat(width),
        height: heightMode == NLMeasureUndefined ? CGFloat.greatestFiniteMagnitude : CGFloat(height)
      )
      let size = measure.fit(available)
      return NLSize(
        width: widthMode == NLMeasureExactly ? width : Float(min(size.width.rounded(.up), available.width)),
        height: heightMode == NLMeasureExactly ? height : Float(min(size.height.rounded(.up), available.height))
      )
    }
  }

  func contentChanged() {
    NLMarkDirty(node)
  }
}
