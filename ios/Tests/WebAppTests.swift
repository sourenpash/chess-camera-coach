import WebKit
import XCTest
@testable import ChessCameraCoach

/// Runs the bundled web app in iOS's own web view, the same way the app does.
@MainActor
final class WebAppTests: XCTestCase {
    private var view: WKWebView!

    override func setUp() async throws {
        view = CoachWebView.make()
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.load(URLRequest(url: CoachWebView.home))
        // The big home-screen board is drawn by the app's own script.
        for _ in 0..<100 {
            // Asking while the page is still being swapped in can fail, so just ask again.
            let squares = try? await view.evaluateJavaScript("document.querySelectorAll('#hero-board .sq').length")
            if squares as? Int == 64 { return }
            try await Task.sleep(for: .milliseconds(200))
        }
        XCTFail("The app did not start")
    }

    private func run(_ script: String) async throws -> Any? {
        let load = "const load = (file) => import(new URL('js/' + file, location.href).href);\n"
        return try await view.callAsyncJavaScript(load + script, contentWorld: .page)
    }

    /// WebKit only calls the handler if its Objective-C name matches exactly.
    func testCameraHandlerIsSeenByWebKit() {
        let name = Selector(("webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:"))
        XCTAssertTrue(CameraPermission().responds(to: name))
    }

    func testCameraCanBeRequested() async throws {
        let ready = try await run("return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia") as? Bool
        XCTAssertEqual(ready, true)
    }

    func testEngineFindsMate() async throws {
        let answer = try await run("""
            const { Engine } = await load('engine.js');
            const engine = new Engine();
            await engine.ready;
            const start = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
            return await new Promise((done) => engine.think({ start, time: 500, info() {}, done }));
            """) as? String
        XCTAssertEqual(answer, "h5f7")
    }

    func testBoardIsFoundInAPicture() async throws {
        // Draw an empty board in perspective, then look for it.
        let error = try await run("""
            const { detectBoard } = await load('detect.js');
            const { homographyFromCorners, invert, project } = await load('geometry.js');
            const corners = [[180, 480], [620, 470], [540, 160], [250, 165]], H = invert(homographyFromCorners(corners));
            const frame = new ImageData(800, 600);
            for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) {
              const [u, v] = project(H, x, y), on = u > 0 && u < 8 && v > 0 && v < 8;
              const c = on ? ((Math.floor(u) + Math.floor(v)) % 2 ? 225 : 70) : 140;
              frame.data.set([c, c, c, 255], (y * 800 + x) * 4);
            }
            const found = detectBoard(frame);
            if (!found) return 999;
            return Math.max(...corners.map((c) => Math.min(...found.corners.map((f) => Math.hypot(c[0] - f[0], c[1] - f[1])))));
            """) as? Double
        XCTAssertLessThan(try XCTUnwrap(error), 4)
    }
}
