# SmartSpeed AI

SmartSpeed AI is a Manifest V3 Chrome extension that adds a floating speed controller to HTML5 videos and can automatically jump through silent sections using the Web Audio API.

## Features

- Detects HTML5 videos on initial page load and dynamically added videos.
- Floating draggable controller with speed controls and a speed overlay.
- Keyboard shortcuts: `S` slower, `D` faster, `R` reset, `A` toggle AI mode.
- Presets from `1x` through `15x`.
- AI Smart Mode detects silence for 2+ seconds and temporarily boosts playback speed.
- Per-site enable, speed, and AI preferences using `chrome.storage.sync`.
- Study Mode, Movie Mode, time saved tracking, and an analytics page.

## Load Unpacked

1. Open your browser(chrome,edge,etc.)  for eg- Chrome and go to `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this folder: `speed controller ext`.
5. Open a page with an HTML5 video and use the floating SmartSpeed AI controller.

## Notes

- Some DRM-heavy or cross-origin video players may block audio analysis. Manual speed controls still work when the browser allows playback-rate changes.
- Chrome may require a direct user interaction before audio analysis starts on a page.
- The extension stores only preferences and aggregate time-saved analytics by hostname.

## Future Improvements
AI scene detection
Subtitle synchronization
Cloud sync
Advanced analytics
Firefox support
Not taker for student
Ai genrated summary 
ads speed increase upto 50x 
and more...

## License

This project is licensed under the MIT License.
