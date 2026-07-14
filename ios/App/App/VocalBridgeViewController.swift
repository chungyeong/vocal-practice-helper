import Capacitor
import WebKit

final class VocalBridgeViewController: CAPBridgeViewController {
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let webView = super.webView(with: frame, configuration: configuration)
        let preparationColor = UIColor(red: 0.9647, green: 0.9608, blue: 0.9451, alpha: 1)

        // Capacitor makes the initial WebView transparent while it loads. Give that
        // transitional surface the same color as the native and web preparation UI.
        webView.backgroundColor = preparationColor
        webView.scrollView.backgroundColor = preparationColor
        webView.isOpaque = false
        return webView
    }
}
