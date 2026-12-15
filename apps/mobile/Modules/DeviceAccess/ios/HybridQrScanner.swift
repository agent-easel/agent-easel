internal import AVFoundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class QrPreviewView: UIView {
  override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

  var previewLayer: AVCaptureVideoPreviewLayer {
    layer as! AVCaptureVideoPreviewLayer
  }

  var onWindowChange: (() -> Void)?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    onWindowChange?()
  }
}

// The camera runs only while the view is on screen and active; each distinct code is reported once.
final class HybridQrScanner: HybridQrScannerSpec, @unchecked Sendable {
  typealias AllowedChildrenType = Never

  let view = QrPreviewView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "app.agenteasel.mobile.qr-scanner")
  private let metadata = MetadataReceiver()
  private var configured = false
  private var lastCode: String?

  override init() throws {
    try super.init()
    view.backgroundColor = .black
    view.previewLayer.session = session
    view.previewLayer.videoGravity = .resizeAspectFill
    view.onWindowChange = { [weak self] in self?.update() }
    metadata.onCode = { [weak self] code in self?.report(code) }
  }

  var active = false {
    didSet { update() }
  }

  var onCode: (any Callback<(String), Void>)?
  var onStatus: (any Callback<(ScannerStatus), Void>)?

  private func report(_ code: String) {
    guard active, code != lastCode else { return }
    lastCode = code
    onCode?.callAndForget(code)
  }

  private func status(_ value: ScannerStatus) {
    onStatus?.callAndForget(value)
  }

  private func update() {
    guard active, view.window != nil else {
      queue.async { [session] in if session.isRunning { session.stopRunning() } }
      return
    }
    lastCode = nil
    status(.starting)
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      start()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
        DispatchQueue.main.async {
          if granted { self?.start() } else { self?.status(.denied) }
        }
      }
    default:
      status(.denied)
    }
  }

  private func start() {
    queue.async { [weak self] in
      guard let self else { return }
      if !self.configured && !self.configure() {
        DispatchQueue.main.async { self.status(.unavailable) }
        return
      }
      self.session.startRunning()
      DispatchQueue.main.async { self.status(.running) }
    }
  }

  private func configure() -> Bool {
    guard let camera = AVCaptureDevice.default(for: .video),
      let input = try? AVCaptureDeviceInput(device: camera),
      session.canAddInput(input)
    else { return false }
    let output = AVCaptureMetadataOutput()
    session.beginConfiguration()
    session.addInput(input)
    guard session.canAddOutput(output) else {
      session.commitConfiguration()
      return false
    }
    session.addOutput(output)
    output.setMetadataObjectsDelegate(metadata, queue: .main)
    output.metadataObjectTypes = [.qr]
    session.commitConfiguration()
    configured = true
    return true
  }
}

final class MetadataReceiver: NSObject, AVCaptureMetadataOutputObjectsDelegate {
  var onCode: ((String) -> Void)?

  func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    for object in metadataObjects {
      if let code = (object as? AVMetadataMachineReadableCodeObject)?.stringValue {
        onCode?(code)
        return
      }
    }
  }
}
