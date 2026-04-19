# PDF Viewer

A lightweight, high-performance PDF viewer for VS Code powered by PDF.js.

## Features

- Opens `.pdf` files directly in the editor as a custom editor
- Zoom in/out/reset with keyboard shortcuts

## Installation

Package and install as VSIX (recommended for local use):

```bash
npm install
npm install -g @vscode/vsce
npm run package
vsce package
code --install-extension vscode-pdf-viewer-0.0.1.vsix
```

Reload VS Code. `.pdf` files will open with this viewer by default.

## Keyboard Shortcuts

| Action     | Windows/Linux | macOS   |
|------------|---------------|---------|
| Zoom In    | `Ctrl+=`      | `Cmd+=` |
| Zoom Out   | `Ctrl+-`      | `Cmd+-` |
| Reset Zoom | `Ctrl+0`      | `Cmd+0` |

## Release Notes

### 0.0.1

Initial release.
