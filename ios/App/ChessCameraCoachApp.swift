import SwiftUI
import WebKit

@main
struct ChessCameraCoachApp: App {
    var body: some Scene {
        WindowGroup {
            CoachView()
                .ignoresSafeArea()
                .persistentSystemOverlays(.hidden)
                .statusBarHidden()
                // The phone stands untouched during a game, so keep it awake.
                .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        }
    }
}

struct CoachView: UIViewRepresentable {
    func makeCoordinator() -> CameraPermission { CameraPermission() }

    func makeUIView(context: Context) -> WKWebView {
        let view = CoachWebView.make()
        view.uiDelegate = context.coordinator
        view.load(URLRequest(url: CoachWebView.home))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}
