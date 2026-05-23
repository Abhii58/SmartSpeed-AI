Build a modern Chrome Extension called “SmartSpeed AI” using Manifest V3.

GOAL:
Create an advanced AI-powered video speed controller extension that works on YouTube, Udemy, Coursera, Netflix, and all HTML5 video websites.

The extension should automatically detect silent/slow moments and intelligently speed up videos while slowing down during important speech moments.

MAIN FEATURES:
1. Detect all HTML5 video elements automatically.
2. Floating draggable speed controller UI on videos.
3. Keyboard shortcuts:
   - S = slower
   - D = faster
   - R = reset to 1x
   - A = toggle AI mode
4. Speed presets:
   - 1x
   - 1.25x
   - 1.5x
   - 2x
   - 3x
   - 4x
   - 6x
   - 8x
   - 10x
   - 15x superspeed
5. AI Smart Mode:
   - Use Web Audio API to analyze audio levels.
   - If silence detected for 2+ seconds:
       increase speed to 2.5x
   - If speaking detected:
       return to user preferred speed
6. Save per-site speed preferences using chrome.storage.sync.
7. Dark futuristic popup UI.
8. Show current speed overlay on top-left of video.
9. Smooth animations.
10. Works on dynamically loaded videos.
11. User can enable/disable extension per website.
12. Minimal CPU usage.

TECH STACK:
- HTML
- CSS
- Vanilla JavaScript
- Chrome Extension Manifest V3
- Web Audio API

STRUCTURE:
Create all required files:
- manifest.json
- background.js
- content.js
- popup.html
- popup.css
- popup.js
- styles.css
- icons/

MANIFEST REQUIREMENTS:
- Use Manifest V3
- Permissions:
  - storage
  - activeTab
  - scripting
- Host permissions:
  - <all_urls>

UI DESIGN:
- Modern glassmorphism
- Neon blue accents
- Rounded corners
- Floating compact controller
- Responsive popup

FUNCTIONAL REQUIREMENTS:
- Automatically inject into all pages with video.
- Detect newly added videos using MutationObserver.
- Prevent duplicate overlays.
- Overlay should not block video controls.
- Extension must work without page refresh.

BONUS FEATURES:
1. “Study Mode”
   - Automatically speed educational videos more aggressively.
2. “Movie Mode”
   - Keep dramatic scenes slower.
3. Time Saved Counter
4. Analytics page showing:
   - Total hours saved
   - Most watched websites
5. Smart subtitle sync.

IMPORTANT:
- Write clean production-level code.
- Use modular architecture.
- Add detailed comments.
- Avoid memory leaks.
- Handle edge cases.
- Optimize performance.
- Include setup instructions.
- Include README.md
- Include error handling everywhere.

EXTRA:
Make the extension feel like a premium productivity tool similar to modern SaaS products.

The final code should be fully working and ready to load into Chrome using “Load Unpacked”.