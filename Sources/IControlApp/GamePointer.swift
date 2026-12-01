import AppKit
import WebKit

/// The passive iPad renderer's seven-vertex arrow (DeviceCursor.m), at the
/// same 1.6× scale. Three points of padding keep the rounded tip unclipped.
@MainActor
enum GamePointer {
    private static let drawing = Data("""
        <svg xmlns="http://www.w3.org/2000/svg" width="42" height="56" viewBox="0 0 42 56">
          <path transform="translate(3 3) scale(1.6)" d="M0 0 V25 L7 19 L13 30 L18 27 L12 16 H22 Z"
                fill="white" stroke="black" stroke-width="1.5" stroke-linejoin="round"/>
        </svg>
        """.utf8)

    static let cursor: NSCursor = {
        guard let image = NSImage(data: drawing) else { return .arrow }
        return NSCursor(image: image, hotSpot: NSPoint(x: 3, y: 3))
    }()

    // Give WebKit the exact same drawing for its hardware cursor and its
    // cross-screen marker. No host pointer bitmap is sent over the USB link.
    static let viewerStyle = WKUserScript(source: """
        document.documentElement.style.setProperty('--game-pointer',
          'url("data:image/svg+xml;base64,\(drawing.base64EncodedString())")');
        """, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
}
