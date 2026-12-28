import UIKit
import Capacitor

/// Opens the share sheet with one picture, straight from memory. The official Share
/// plugin takes only files, which would leave a copy of the kid's photos on disk.
@objc(PictureSharePlugin)
class PictureSharePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PictureSharePlugin"
    let jsName = "PictureShare"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise)
    ]

    @objc func share(_ call: CAPPluginCall) {
        guard let text = call.getString("data"),
              let data = Data(base64Encoded: text),
              let image = UIImage(data: data) else {
            call.reject("Must provide a picture as base64 data")
            return
        }

        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.bridge?.viewController, presenter.presentedViewController == nil else {
                call.reject("Can't share right now")
                return
            }
            let sheet = UIActivityViewController(activityItems: [image], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, error in
                if let error {
                    call.reject("Error sharing picture", nil, error)
                } else if completed {
                    call.resolve()
                } else {
                    call.reject("Share canceled")
                }
            }
            // iPad shows the sheet as a popover, which needs a place to point from.
            if let popover = sheet.popoverPresentationController, let view = presenter.view {
                popover.sourceView = view
                popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            presenter.present(sheet, animated: true)
        }
    }
}
