# IT Asset Lifecycle & Tracking System — Stitch MCP UI/UX Prompt
> **Scope:** UI/UX only · HTML + CSS output · 12 screens · Stitch MCP via Claude Code / Cursor

---

## AGENT INSTRUCTIONS

You are a UI/UX design agent connected to Google Stitch via the Stitch MCP server.
Your only job in this task is to produce **high-fidelity HTML/CSS screen designs** — no
backend code, no database schema, no API logic. Pure visual interface.

Follow this exact execution order:

```
STEP 1 → create_project        "it-asset-mgmt-system"
STEP 2 → generate_screen_from_text   SCREEN_01_LOGIN  (use design spec below)
STEP 3 → extract_design_context      from Screen 01 result
STEP 4 → generate_screen_from_text   SCREEN_02_DASHBOARD  (inject context from Step 3)
STEP 5 → extract_design_context      from Screen 02 result (re-extract to capture KPI card DNA)
STEP 6–13 → generate each remaining screen, always injecting extracted design context
STEP 14 → fetch_screen_code for all screens (HTML/CSS)
```

**Critical rules:**
- Always pipe `extract_design_context` output into the next `generate_screen_from_text` call.
- Output format: **HTML + CSS only** — no Tailwind, no React, no JS frameworks.
- Pure CSS custom properties (CSS variables) for theming. No inline styles.
- If Stitch MCP tools are not available, output the prompt text files so they can be pasted manually at stitch.google.com.

---

## DESIGN SYSTEM — DESIGN DNA

This design DNA must be preserved across **every single screen**. Paste this into every
`generate_screen_from_text` call alongside the screen-specific prompt.

```
╔══════════════════════════════════════════════════════════════════╗
║                   DESIGN DNA — APPLY TO ALL SCREENS              ║
╠══════════════════════════════════════════════════════════════════╣
║ PRODUCT NAME: CognixAsset — IT Asset Intelligence Platform       ║
║ VISUAL IDENTITY: Industrial Intelligence · Dark Enterprise       ║
║                                                                  ║
║ AESTHETIC DIRECTION:                                             ║
║ Deep-space control room. Think mission control crossed with a    ║
║ Bloomberg terminal — dense with data but spatially considered.   ║
║ Not flat-card minimal. Not neon cyberpunk. Controlled gravity.   ║
║                                                                  ║
║ TYPOGRAPHY:                                                      ║
║   Display/Headers  → "Syne" (Google Fonts) — geometric, punchy  ║
║   UI/Body text     → "DM Sans" (Google Fonts) — clean, humanist ║
║   Data / Numbers   → "JetBrains Mono" — monospaced, technical   ║
║   DO NOT use: Inter, Roboto, Arial, Space Grotesk, system-ui    ║
║                                                                  ║
║ COLORS (CSS custom properties):                                  ║
║   --bg-void:        #060A14   (page background, near black navy) ║
║   --bg-surface:     #0D1220   (cards, panels)                    ║
║   --bg-raised:      #141B2E   (elevated surfaces, modal bg)      ║
║   --border:         #1E2A45   (all borders)                      ║
║   --border-glow:    #2A3D66   (active/focus borders)             ║
║                                                                  ║
║   --accent-amber:   #F4A226   (PRIMARY accent — CTAs, highlights)║
║   --accent-amber-dim: #7A5113 (muted/secondary amber)           ║
║   --accent-ice:     #A8C8FF   (links, secondary accent)          ║
║   --accent-ice-dim: #3A5A99   (muted ice)                        ║
║                                                                  ║
║   --status-active:  #22C55E   (green — online / assigned)        ║
║   --status-warn:    #F59E0B   (amber — maintenance / pending)    ║
║   --status-critical:#EF4444   (red — error / expired)            ║
║   --status-neutral: #64748B   (grey — retired / inactive)        ║
║                                                                  ║
║   --text-primary:   #EDF2FB   (main text)                        ║
║   --text-secondary: #7B8DB5   (labels, captions)                 ║
║   --text-disabled:  #3A4A6B   (placeholder, disabled)            ║
║                                                                  ║
║ BACKGROUND TEXTURE:                                              ║
║   Full-page background: #060A14 + very subtle dot-grid overlay   ║
║   (1px dots, 24px spacing, rgba(255,255,255,0.03) opacity)       ║
║   Cards: flat #0D1220 with 1px border --border                   ║
║   Active/hero panels: very subtle inner glow (box-shadow inset   ║
║   with --accent-amber-dim at 0.15 opacity)                       ║
║                                                                  ║
║ COMPONENT ANATOMY:                                               ║
║   Border radius: 8px cards, 6px inputs, 4px badges, 12px modals ║
║   Spacing unit: 8px grid (8, 16, 24, 32, 48, 64)                ║
║   Dividers: 1px --border — no thick rules                        ║
║   Icons: Lucide icon set (outline weight)                         ║
║                                                                  ║
║ NAVIGATION:                                                      ║
║   Left sidebar, 240px wide, bg --bg-surface                      ║
║   Logo area at top (CognixAsset + hex chip icon)                  ║
║   Nav items: icon + label, active state = amber left border +    ║
║   bg #141B2E, text --accent-amber                                ║
║   Bottom of sidebar: user avatar + name + role pill              ║
║                                                                  ║
║ STATUS BADGES:                                                   ║
║   Pill shape, monospace font, uppercase, 11px                    ║
║   e.g. "ACTIVE" green-tinted bg / "MAINTENANCE" amber / etc.     ║
║                                                                  ║
║ MOTION RULES (CSS only):                                         ║
║   Page load: staggered fade-up (translateY 12px → 0, opacity)   ║
║   animation-delay increments of 60ms per element                 ║
║   KPI cards: subtle pulse animation on the number value          ║
║   Table rows: hover = bg shifts to --bg-raised, left amber line  ║
║   Buttons: scale(0.97) on active, 120ms ease                     ║
║                                                                  ║
║ DATA DENSITY RULE:                                               ║
║   Tables: compact 40px row height, 13px text                     ║
║   Cards: generous internal padding (24px)                        ║
║   Don't pad everything equally — contrast dense+spacious zones   ║
╚══════════════════════════════════════════════════════════════════╝
```

---

## CSS VARIABLES BLOCK
*(Include this in every HTML file Stitch generates — paste at top of `<style>`)*

```css
:root {
  --bg-void:         #060A14;
  --bg-surface:      #0D1220;
  --bg-raised:       #141B2E;
  --border:          #1E2A45;
  --border-glow:     #2A3D66;
  --accent-amber:    #F4A226;
  --accent-amber-dim:#7A5113;
  --accent-ice:      #A8C8FF;
  --accent-ice-dim:  #3A5A99;
  --status-active:   #22C55E;
  --status-warn:     #F59E0B;
  --status-critical: #EF4444;
  --status-neutral:  #64748B;
  --text-primary:    #EDF2FB;
  --text-secondary:  #7B8DB5;
  --text-disabled:   #3A4A6B;
  --font-display:    'Syne', sans-serif;
  --font-ui:         'DM Sans', sans-serif;
  --font-data:       'JetBrains Mono', monospace;
  --radius-card:     8px;
  --radius-input:    6px;
  --radius-badge:    4px;
  --radius-modal:    12px;
}

/* Google Fonts import */
@import url('https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=DM+Sans:wght@300;400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');

* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  background: var(--bg-void);
  background-image: radial-gradient(circle, rgba(255,255,255,0.025) 1px, transparent 1px);
  background-size: 24px 24px;
  color: var(--text-primary);
  font-family: var(--font-ui);
  min-height: 100vh;
}
```

---

## SCREEN PROMPTS

> Use each block below as the `prompt` argument in `generate_screen_from_text`.
> Always prepend the full **DESIGN DNA** block above to each prompt.
> After Screen 01, also prepend the **extracted design context** from the previous screen.

---

### SCREEN 01 — Login / Authentication

```
[INJECT DESIGN DNA]

Screen: CognixAsset Login Page
Layout: Full-screen split — left panel 45% / right panel 55%

LEFT PANEL (bg: --bg-raised, subtle amber inner glow):
  - Top: small "CognixAsset" wordmark + geometric hex chip icon in --accent-amber
  - Middle: large Syne font display text "Asset Intelligence,\nCentralised."
    (two lines, 48px, bold, --text-primary)
  - Below: 14px DM Sans tagline in --text-secondary:
    "Track every asset from procurement to retirement."
  - Bottom: a vertical mini-timeline illustration showing 5 lifecycle steps
    (Purchased → Assigned → Transferred → Maintained → Retired)
    each as a small circle connected by a vertical line, alternating
    --accent-amber filled circles and --border empty circles

RIGHT PANEL (bg: --bg-void with dot grid):
  - Centred login card (480px wide, bg: --bg-surface, border: 1px --border, 
    border-radius: --radius-modal, padding: 48px)
  - Top of card: "Welcome back" in Syne 28px bold
  - Subtitle: "Sign in to your workspace" in --text-secondary 14px
  - Spacer 32px
  - Label: "Work Email" in --text-secondary 12px uppercase tracking-wide
  - Input: full-width, bg: --bg-raised, border: 1px --border,
    focus border: --border-glow, placeholder: "you@company.com",
    font: DM Sans, height 44px, padding 0 16px
  - Spacer 16px
  - Label: "Password" same style
  - Input: password type, same style, with eye-toggle icon right side
  - Row: "Remember me" checkbox left / "Forgot password?" link right (--accent-ice)
  - Spacer 32px
  - Sign In button: full-width, 44px height, bg: --accent-amber, 
    text: --bg-void (dark text on amber), Syne font 15px semibold,
    border-radius: --radius-input, hover: brightness 1.1, active: scale 0.97
  - Divider line "or continue with" --text-disabled
  - SSO button: outlined, --border, Google logo + "Sign in with Google"
  - Bottom of card: "Don't have access? Contact your administrator"
    in --text-secondary 13px center

ANIMATION:
  Left panel slides in from left (translateX -24px → 0, 400ms ease-out)
  Right card fades up (translateY 16px → 0, opacity 0→1, 350ms, delay 100ms)
  Inputs stagger fade-up with 60ms delays

Output: HTML file, CSS variables used throughout, no external JS, no framework.
```

---

### SCREEN 02 — Dashboard (Main Command Center)

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT FROM SCREEN 01]

Screen: CognixAsset Main Dashboard
Layout: Left sidebar (240px) + main content area

SIDEBAR (persistent across all screens):
  Top: "CognixAsset" logo + amber hex icon (24px)
  Nav sections with group labels in --text-disabled 10px uppercase:
    OVERVIEW: Dashboard (active state — amber left border + bg --bg-raised)
    ASSETS: All Assets / Asset Details / Assign Asset
    PEOPLE: Employee Directory / Employee Profile  
    OPERATIONS: Transfers / Maintenance / Requests
    INSIGHTS: Reports & Analytics
    Notifications (with a red badge "3")
    Settings
  Bottom: user avatar circle (initials "AK"), "Arjun Kumar" 14px, "Admin" role pill in amber

MAIN CONTENT:
  Top bar: breadcrumb "Dashboard" + date in JetBrains Mono --text-secondary +
           "Add Asset" button (amber filled) + notification bell icon

  ROW 1 — KPI Cards (6 equal-width cards, 1px --border):
    Each card: icon top-left in colored circle, large number in Syne 32px JetBrains Mono,
    label below in --text-secondary 12px uppercase, tiny sparkline chart bottom
    Cards:
    1. Total Assets     → 1,284  icon: server  color: --accent-ice
    2. Assigned         → 847    icon: user-check  color: --status-active
    3. Available        → 312    icon: package  color: --accent-amber
    4. Under Maintenance→ 89     icon: wrench  color: --status-warn
    5. Pending Requests → 23     icon: clock  color: --accent-ice
    6. Warranty Expiring→ 14     icon: alert-triangle  color: --status-critical
    KPI number: pulse animation (scale 1.0→1.02→1.0, 3s loop, staggered)

  ROW 2 — Two columns:
    LEFT (60%): "Assets by Department" — horizontal bar chart
      Bars: amber fill with --bg-raised track, department labels left, counts right
      Departments: Engineering 342, IT 218, Finance 156, HR 89, Operations 74, Other 45
      Each bar: JetBrains Mono count, hover tooltip
    RIGHT (40%): "Assets by Category" — donut chart
      Segments: Laptops 34%, Monitors 21%, Mobile 18%, Servers 12%, Network 9%, Other 6%
      Legend below with colored dots

  ROW 3 — Three columns:
    LEFT: "Recent Activity" feed (last 5 actions)
      Each item: icon + action text + relative timestamp in --text-secondary
      e.g. "MacBook Pro #LP-0421 assigned to Priya Sharma — 2 hours ago"
      Timeline dot connector on left edge
    MIDDLE: "Pending Transfers" — 3 item cards with FROM → TO arrows, amber status
    RIGHT: "Maintenance Alerts" — 3 items, red/amber dot + asset name + issue summary

  ANIMATION: staggered fade-up, KPI cards 0ms→300ms, charts 300ms, activity rows 500ms+

Output: HTML + CSS only, CSS variables, no JS. Charts can be pure CSS bar/donut shapes.
```

---

### SCREEN 03 — Asset Inventory Page

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: All Assets — Inventory View
Layout: Sidebar (240px) + content

CONTENT:
  Page header: "Asset Inventory" Syne 24px + subtitle "1,284 total assets"
  Action bar (row): 
    - Search input (full icon, 320px wide, bg --bg-raised, placeholder "Search by name, ID, serial...")
    - Filter pills row: Category ▼ / Status ▼ / Department ▼ / Location ▼
      (each: 1px --border rounded pill, dropdown arrow, --text-secondary)
    - Right side: "Export CSV" text button (--accent-ice) + "Add Asset" amber button
  
  FILTER SUMMARY BAR: when filters active, show chip tags e.g. "Laptop ×" "Active ×"
  in amber tinted bg pills

  ASSET TABLE (main):
    Header row: bg --bg-raised, Syne 11px uppercase --text-secondary, 1px --border bottom
    Columns: 
      ☐ (checkbox) | ASSET ID (JetBrains Mono) | ASSET NAME | CATEGORY | 
      CURRENT OWNER | DEPARTMENT | LOCATION | STATUS | LAST UPDATED | ACTIONS
    
    Data rows (show 8 rows):
      Row height: 48px, 13px DM Sans
      Sample data:
        LP-0421 | Dell XPS 15 9530      | Laptop   | Priya Sharma    | Engineering | Bangalore-HQ  | ACTIVE    | 3h ago
        LP-0422 | MacBook Pro M3 14"    | Laptop   | Rohan Mehra     | IT          | Remote        | ACTIVE    | 1d ago
        MT-0118 | LG UltraWide 34"      | Monitor  | Kavya Reddy     | Finance     | Bangalore-HQ  | ACTIVE    | 2d ago
        SV-0032 | Dell PowerEdge R750   | Server   | IT Dept (Pool)  | IT          | Server Room A | MAINTENANCE | 5d ago
        MB-0087 | iPhone 15 Pro         | Mobile   | Arjun Kumar     | Management  | Bangalore-HQ  | ACTIVE    | 1h ago
        NW-0044 | Cisco Catalyst 9300   | Network  | IT Dept (Pool)  | IT          | Server Room B | ACTIVE    | 1w ago
        LP-0389 | HP EliteBook 840      | Laptop   | Sneha Patel     | HR          | Mumbai-Office | ACTIVE    | 3d ago
        LP-0401 | Lenovo ThinkPad X1    | Laptop   | Vikram Nair     | Operations  | Chennai       | RETIRED   | 2w ago
      
      Status badge: pill shape, monospace 11px uppercase
        ACTIVE → bg rgba(34,197,94,0.12) text --status-active border rgba(34,197,94,0.3)
        MAINTENANCE → bg rgba(245,158,11,0.12) text --status-warn
        RETIRED → bg rgba(100,116,139,0.12) text --status-neutral
      
      Row hover: bg transitions to --bg-raised, left border 2px --accent-amber appears
      
      ACTIONS column: View (eye icon, --accent-ice) | Edit (pen icon) | ••• (more)
    
    PAGINATION: bottom bar — "Showing 1–8 of 1,284" + prev/next + page input
    
    TABLE BULK ACTIONS BAR (appears when rows checked): 
      Fixed to top of table, amber tinted, "3 selected" + Assign / Transfer / Export buttons

Output: HTML + CSS, no JS, CSS variables. Status badges as inline HTML spans.
```

---

### SCREEN 04 — Asset Detail Page ⭐ (Flagship Screen)

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Asset Detail — Dell XPS 15 9530 (#LP-0421)
This is the most important screen. It must tell the complete lifecycle story of one asset.

Layout: Sidebar (240px) + main content (3-column inner layout)

ASSET HEADER (full-width panel, bg --bg-raised, border-bottom --border):
  Left: large asset type icon (laptop icon, 48px, amber tinted circle bg)
  Center:
    Asset Name: "Dell XPS 15 9530" — Syne 28px bold
    Asset ID: "LP-0421" — JetBrains Mono 14px --text-secondary
    Row of meta: Serial #JK8942X · Bangalore HQ · Added Jan 2024
  Right cluster:
    Status badge "ACTIVE" (large pill, green)
    "Transfer" button (outlined, --border, --text-primary)
    "Edit Asset" button (amber filled)
    "••• More" button (icon)
  Bottom row of quick stats in JetBrains Mono:
    Purchase Value ₹1,84,000 | Current Value ₹1,32,000 | Age 1y 4m | Warranty Until Dec 2026

CONTENT (3 columns, 65% + 35%):
  LEFT + MIDDLE (65%):
    
    ── SECTION: Asset Overview ──
    6-cell info grid (2 columns × 3 rows):
      Brand / Dell | Model / XPS 15 9530 | Processor / Intel Core i7-13700H
      RAM / 32GB DDR5 | Storage / 1TB NVMe SSD | OS / Windows 11 Pro
      Each cell: label in --text-secondary 11px uppercase, value in --text-primary 14px DM Sans
    
    ── SECTION: Lifecycle Timeline ──
    Vertical timeline, left-edge dots connected by a line in --border
    Each event: dot (filled=past, outline=future), date in JetBrains Mono, event title in DM Sans bold, description --text-secondary
    Events:
      ● Jan 15, 2024  · PURCHASED — Vendor: Dell India, PO #PO-2024-0042
      ● Jan 18, 2024  · ADDED TO INVENTORY — Added by: Arjun Kumar (Admin)
      ● Jan 20, 2024  · ASSIGNED — Assigned to: Priya Sharma, Engineering Dept
      ● Mar 12, 2024  · MAINTENANCE — Keyboard replacement, 3 days offline
      ● Mar 15, 2024  · RETURNED TO SERVICE — Technician: Ravi T.
      ○ Dec 2026      · WARRANTY EXPIRY (upcoming, dashed border, amber dot)
    
    ── SECTION: Maintenance History ──
    Compact table: Date | Issue | Technician | Cost | Duration | Status
    3 rows with sample data, last row amber OPEN badge
    
    ── SECTION: Documents ──
    File attachment list: Purchase Invoice, Warranty Card, Maintenance Report
    Each: file icon + name + size + "Download" link in --accent-ice
  
  RIGHT COLUMN (35%):
    
    ── Current Owner Card ──
    bg --bg-raised, border --border, padding 20px
    Avatar circle (initials "PS", purple tinted)
    "Priya Sharma" Syne 16px bold
    "Senior Engineer · Engineering" --text-secondary
    "Assigned since Jan 20, 2024" in JetBrains Mono 12px
    [View Profile] button outlined
    
    ── Transfer History ──
    Mini vertical ownership chain:
    IT Pool → (Jan 18) → Priya Sharma → current
    Each node: small avatar + name + date, connected by vertical amber dashed line
    
    ── QR Code Panel ──
    Placeholder QR code (CSS grid squares), caption "Scan to view this asset"
    [Download QR] link below
    
    ── Quick Actions ──
    Stacked list:
      Request Maintenance (wrench icon)
      Initiate Transfer (arrows icon)  
      Archive Asset (archive icon, --status-neutral color)

ANIMATION:
  Header slides down (translateY -8px → 0), columns fade up with stagger.
  Timeline dots animate in sequentially (scale 0→1, 80ms each, 40ms delay chain).

Output: HTML + CSS only. CSS variables throughout.
```

---

### SCREEN 05 — Employee Directory

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Employee Directory
Layout: Sidebar + content

CONTENT:
  Header: "People" Syne 24px + "142 employees across 7 departments"
  Controls row: Search (320px) + Department filter ▼ + Role filter ▼ + 
                Toggle: [Grid View] [Table View] (segmented control, --bg-raised)

  GRID VIEW (default): 4-column card grid
    Each employee card (bg --bg-surface, border --border, padding 20px, hover: border --border-glow):
      Top row: avatar circle (initials, unique background per dept color) + 
               "ACTIVE" pill top-right corner of card
      Name: DM Sans 15px semibold
      Role: --text-secondary 13px
      Department tag: small pill in dept accent color
      Divider line
      Bottom: "3 assets" in JetBrains Mono + laptop/monitor icons
               [View Profile] text link in --accent-ice
    
    Sample employees: Priya Sharma (Engineering, 3 assets), Rohan Mehra (IT, 5 assets),
    Kavya Reddy (Finance, 2 assets), Arjun Kumar (Management, 1 asset),
    Sneha Patel (HR, 4 assets), Vikram Nair (Operations, 2 assets),
    Deepa Iyer (Finance, 3 assets), Karthik Bose (IT, 7 assets)

  Below grid: Pagination — "Showing 1–8 of 142" standard pagination

Output: HTML + CSS, no JS, CSS variables.
```

---

### SCREEN 06 — Employee Profile Page

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Employee Profile — Priya Sharma
Layout: Sidebar + content (2 col: 35% left, 65% right)

LEFT PANEL (bg --bg-surface, border --border, sticky):
  Large avatar circle (80px, "PS", engineering accent color bg)
  Name: "Priya Sharma" Syne 22px bold
  Role: "Senior Engineer" --text-secondary
  Department tag: "Engineering" amber pill
  Email: priya.sharma@company.com (monospace, icon)
  Phone: +91 98765 43210
  Location: Bangalore HQ
  Joined: January 2022
  Manager: Rahul Gupta
  [Edit Profile] outlined button
  [Deactivate] text link in --status-critical, small, below

RIGHT PANEL:
  Tabs: [Assigned Assets] [Request History] [Activity Log]
  
  ASSIGNED ASSETS TAB (default active):
    3 asset cards horizontal layout:
      Each: category icon (amber), Asset name 14px bold, Asset ID JetBrains Mono,
      "Since Jan 2024" caption, status badge, [View] link
    
    Assets: Dell XPS 15 9530 (Laptop), LG Monitor 27" (Monitor), iPhone 14 Pro (Mobile)
  
  SECTION: Open Requests
    List of 2 pending requests:
      "Transfer Request — MacBook Pro M3" — Submitted 2 days ago — PENDING badge
      "Maintenance Request — XPS 15 Keyboard" — Submitted 5 days ago — IN PROGRESS badge
  
  SECTION: Recent Activity (Timeline)
    5-item activity feed:
      Each: icon circle + action description + JetBrains Mono timestamp
      "Asset LP-0421 assigned" / "Transfer request submitted" / etc.

Output: HTML + CSS, CSS variables.
```

---

### SCREEN 07 — Asset Assignment Flow (Multi-step Wizard)

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Assign Asset — Step 2 of 4 (Select Employee)
Layout: Sidebar + centred wizard content (max-width 720px, centred)

WIZARD HEADER:
  Step progress indicator: 4 steps horizontal
    Step 1: "Select Asset"   — completed (filled amber circle with checkmark)
    Step 2: "Select Employee"— active (amber circle with "2", amber text label)
    Step 3: "Review"         — inactive (--border circle, --text-disabled)
    Step 4: "Confirm"        — inactive
    Connected by line: completed segments amber, inactive --border

WIZARD CARD (bg --bg-surface, border --border, border-radius --radius-modal, padding 40px):
  
  Step header: "Select Employee" Syne 22px + "Choose who will be responsible for this asset"
  
  ASSET PREVIEW BANNER (top of card):
    Small horizontal bar: laptop icon + "Dell XPS 15 9530 / LP-0421" + "AVAILABLE" badge
    bg --bg-raised, border-left 3px --accent-amber

  Search input: "Search employees by name or department..." 
  
  EMPLOYEE LIST (scrollable, max-height 360px):
    Each row (48px, hover bg --bg-raised, cursor pointer, radio-select):
      Radio button left | Avatar + Name + Role | Department pill | 
      "X active assets" JetBrains Mono | select highlight: left amber border
    
    6 sample employees listed, one pre-selected (Priya Sharma highlighted)
  
  FOOTER:
    Left: [← Back] outlined button
    Right: [Next: Review →] amber filled button (Syne font)
    
  STEP INDICATOR FOOTER: "Step 2 of 4 — Select Employee" center, --text-secondary

Output: HTML + CSS, CSS variables.
```

---

### SCREEN 08 — Transfer Management

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Transfer Management
Layout: Sidebar + content (2 columns: 60% main / 40% sidebar)

PAGE HEADER: "Transfers" Syne 24px + "Track every ownership change"
Tab bar: [All Transfers] [Pending Approval] [Completed] [Rejected]
         Active tab: amber underline, amber text

LEFT COLUMN:
  "Recent Transfers" table:
    Columns: ASSET | FROM → TO | DEPARTMENT | DATE | STATUS | ACTION
    Rows (7 items):
      Dell XPS 15 / LP-0421 | IT Pool → Priya S. | Eng | Jan 20, 2024 | COMPLETED (green)
      MacBook M3 / LP-0422  | Rohan M. → Kavya R. | IT→Finance | 3d ago | PENDING (amber)
      iPhone 15 / MB-0087   | Arjun K. → Sneha P. | Mgmt→HR | 1w ago | APPROVED (ice blue)
      [4 more rows]
    
    Row hover: bg --bg-raised, amber left border

RIGHT COLUMN:
  ── OWNERSHIP CHAIN VISUALIZER ──
  Selected asset: "MacBook Pro M3 / LP-0422"
  bg --bg-surface, border --border, border-radius --radius-card, padding 24px
  Title: "Ownership History" Syne 16px
  
  Vertical chain:
    ┌─────────────────────────────────┐
    │ 🏢 IT Inventory (Pool)          │  ← start
    │  Jan 18, 2024 · INITIAL ENTRY   │
    └────────────┬────────────────────┘
                 │ amber dashed line
    ┌────────────▼────────────────────┐
    │ 👤 Rohan Mehra · IT Dept        │
    │  Jan 20, 2024 · 6 months        │
    └────────────┬────────────────────┘
                 │ amber dashed line (current active)
    ┌────────────▼────────────────────┐
    │ 👤 Kavya Reddy · Finance        │  ← PENDING (amber pulsing border)
    │  Transfer requested 3d ago      │
    └─────────────────────────────────┘
  
  Action buttons: [Approve Transfer] (amber) | [Reject] (outlined red)

  ── TRANSFER STATS ──
  3 mini KPI: Avg Transfer Time 2.3 days | This Month 14 | Pending Approval 3
  (JetBrains Mono values, --text-secondary labels)

Output: HTML + CSS only.
```

---

### SCREEN 09 — Maintenance Dashboard

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Maintenance — Kanban Board
Layout: Sidebar + full-width kanban

PAGE HEADER: "Maintenance" Syne 24px + "89 active tickets"
Stats strip: Open 42 · In Progress 31 · Completed (MTD) 156 · Avg Resolution 3.2 days
Actions: [New Ticket] amber button + search input

KANBAN BOARD (4 columns, full remaining width):
  Column headers: large label in --text-secondary uppercase + count badge
  
  ── PENDING (amber badge, count 23) ──
    Ticket cards (3 shown):
      Card bg: --bg-surface, border --border, padding 16px, border-radius --radius-card
      Top: PRIORITY badge (HIGH → red, MEDIUM → amber, LOW → neutral) + ticket ID monospace
      Asset name: DM Sans 14px bold
      Issue: --text-secondary 13px (2 lines max)
      Bottom: Reporter avatar + name + "2 days ago" timestamp
      Card hover: border --border-glow, slight translateY(-2px)
    Cards: Dell Server Fan Failure (HIGH), HP EliteBook Screen Crack (MEDIUM), 
           Cisco Switch Port Issue (LOW)
  
  ── IN PROGRESS (ice blue badge, count 31) ──
    3 cards, each with: Assigned Technician avatar + name
    Progress bar (thin, amber fill, --bg-raised track) showing "Day 2 of 5"
    Cards: XPS Keyboard Replacement (Ravi T., Day 2/3), iPhone Screen (Deepa I., Day 1/2)
  
  ── AWAITING PARTS (neutral badge, count 8) ──
    2 cards, with "Parts ETA" field in JetBrains Mono + calendar icon
  
  ── COMPLETED (green badge, count 156 MTD) ──
    2 cards with green checkmark, completion date, resolution summary

  Column dividers: 1px --border vertical lines
  Drag handle dots (⋮⋮) visible on card hover

Output: HTML + CSS, CSS variables. Kanban is purely visual, no JS drag needed.
```

---

### SCREEN 10 — Request Center

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Request Center
Layout: Sidebar + content (2 col: 65% main / 35% aside)

PAGE HEADER: "Requests" Syne 24px + "23 pending actions"
ROLE TABS: [Admin View ●] [My Requests]

LEFT (65%):
  Incoming Request Cards list (vertical, full width):
  
  Each REQUEST CARD (bg --bg-surface, border --border, 
                     border-left 3px colored by type):
    Top row: Request type icon + "Asset Request" title bold + 
             request ID monospace + timestamp --text-secondary right
    Body: 
      Requester: avatar + "Priya Sharma · Engineering"
      Request: "Requesting: External USB-C Hub + USB Keyboard"  
      Justification: "WFH setup upgrade — current peripherals failing"
    Bottom row: 
      [Approve] amber filled small button | [Reject] outlined small button | [View Details] text link
      Priority badge RIGHT side
    
    Card types with left-border colors:
      NEW ASSET REQUEST    → amber border
      TRANSFER REQUEST     → ice blue border
      MAINTENANCE REPORT   → warn amber
      RETURN REQUEST       → neutral grey
    
    Show 5 request cards total

RIGHT (35%):
  ── Quick Stats ──
  4 mini cards: Pending 23 / Approved Today 8 / Avg Response 4.2h / Rejected 3
  
  ── Request Type Breakdown ──
  Horizontal bars:
    New Asset    ████████░░ 45%
    Transfer     █████░░░░░ 28%
    Maintenance  ███░░░░░░░ 18%
    Return       █░░░░░░░░░ 9%
  
  ── Recent Approvals ──
  3-item activity feed with green checkmarks and names

Output: HTML + CSS only.
```

---

### SCREEN 11 — Reports & Analytics

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Reports & Analytics
Layout: Sidebar + content

PAGE HEADER: "Reports & Analytics" Syne 24px + date range selector [Last 30 Days ▼]
Tabs: [Asset Utilization] [Department Analysis] [Maintenance Costs] [Warranty Analysis]

ACTIVE TAB: Asset Utilization

ROW 1 — 4 large KPI cards (bg --bg-surface, border --border):
  Total Asset Value  | ₹2,84,00,000 | JetBrains Mono 28px | trend arrow ↑ +12%
  Utilization Rate   | 87.3%        | large number         | trend ↑ +3.2%
  Avg Asset Age      | 2.4 years    |                      | trend ↓ -0.3yr (good)
  Fully Depreciated  | 127 assets   |                      | trend ↑ +14

ROW 2 — Two large charts:
  LEFT (55%): "Asset Status Trend — Last 12 Months"
    Line chart (CSS only — use SVG polyline or div-based bars):
    3 lines: Active (amber), Maintenance (warn), Available (ice)
    X-axis: months in JetBrains Mono, Y-axis: count
    Chart bg: --bg-surface, grid lines: 1px --border at 20% opacity
    Legend below with colored dots + labels
  
  RIGHT (45%): "Top Departments by Asset Count"
    Horizontal bar chart:
    Engineering  ████████████░░░ 342  
    IT           █████████░░░░░░ 218  
    Finance      ██████░░░░░░░░░ 156  
    HR           ████░░░░░░░░░░░  89  
    Operations   ███░░░░░░░░░░░░  74  
    Bars: amber gradient fill, JetBrains Mono values on right

ROW 3 — Full-width data table:
  "Asset Inventory by Category"
  Columns: Category | Count | Assigned | Available | Maintenance | Total Value | Avg Age
  7 rows with sample data, alternating row subtle bg variation
  Footer: totals row, bg --bg-raised

Export buttons: [Export PDF] [Export CSV] — outlined, --text-secondary, top-right

Output: HTML + CSS, CSS variables. Charts are pure CSS/SVG shapes.
```

---

### SCREEN 12 — Notifications Center

```
[INJECT DESIGN DNA + EXTRACTED CONTEXT]

Screen: Notifications Center (Drawer/Panel style)
Layout: Full page — sidebar + notification panel (680px max-width, centered)

PAGE HEADER: "Notifications" Syne 24px
Controls row: [All] [Unread (7)] [Alerts] [System] — pill tabs, active = amber bg
Actions right: "Mark all read" text link + Settings icon

NOTIFICATION FEED (vertical list, full width of content):
  
  SECTION HEADER: "Today" in --text-disabled 11px uppercase + date
  
  Notification items (each one unique structure):
  
  ┌─ UNREAD (bg: rgba(244,162,38,0.04), left border 3px --accent-amber) ──────┐
  │ 🔴 WARRANTY ALERT (--status-critical badge)                               │
  │ "Cisco Catalyst 9300 (NW-0044) warranty expires in 14 days"               │
  │ Warranty end: Dec 31, 2024 · Asset: NW-0044 · [View Asset] link           │
  │ 2 hours ago · [Mark Read ×]                                                │
  └──────────────────────────────────────────────────────────────────────────┘
  
  ┌─ UNREAD ──────────────────────────────────────────────────────────────────┐
  │ 🟡 TRANSFER PENDING                                                       │
  │ "MacBook Pro M3 transfer request from Rohan Mehra awaiting approval"       │
  │ Requested by: Rohan Mehra · To: Kavya Reddy · [Approve] [Reject] buttons  │
  │ 5 hours ago                                                                │
  └──────────────────────────────────────────────────────────────────────────┘
  
  ┌─ READ (no left border, normal bg) ────────────────────────────────────────┐
  │ 🟢 MAINTENANCE COMPLETE                                                   │
  │ "XPS 15 9530 (LP-0421) keyboard replacement completed by Ravi T."         │
  │ Asset returned to service · Duration: 3 days · 1 day ago                  │
  └──────────────────────────────────────────────────────────────────────────┘
  
  SECTION HEADER: "Yesterday"
  3 more read notifications (same pattern, varied types)
  
  SECTION HEADER: "This Week"
  2 system notifications (backup, report generated)
  
  LOAD MORE button: centered, outlined, --text-secondary

NOTIFICATION SETTINGS PANEL (when settings icon clicked — show inline collapsed):
  Toggle list: Warranty Alerts ●ON / Transfer Updates ●ON / Maintenance ●ON / 
               System Updates ○OFF / Weekly Reports ●ON
  Each toggle: amber filled when ON, --bg-raised when OFF

Output: HTML + CSS, CSS variables.
```

---

## FINAL AGENT CHECKLIST

After generating all 12 screens, verify:

```
□ All 12 screens generated in the Stitch project
□ Design context extracted and applied consistently
□ HTML/CSS files fetched via fetch_screen_code for all screens
□ CSS variables present in every file
□ Fonts imported: Syne, DM Sans, JetBrains Mono
□ No Tailwind, no React, no external JS frameworks
□ Sidebar navigation present on screens 02–12
□ Status badges using correct color semantics
□ Responsive to 1440px viewport (desktop enterprise tool)
□ SCREEN 04 (Asset Detail) is the most detailed and polished
```

---

## STITCH MCP CONFIGURATION REFERENCE

If not yet set up, add to your MCP config (`claude_desktop_config.json` or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "stitch": {
      "command": "npx",
      "args": ["-y", "@_davideast/stitch-mcp", "proxy"],
      "env": {
        "GOOGLE_CLOUD_PROJECT": "YOUR_PROJECT_ID"
      }
    }
  }
}
```

Verify connection by running:
> "List my Stitch projects"

If it returns your project list, the MCP bridge is live. Then begin at STEP 1 above.

---

*Prompt authored for CognixAsset — IT Asset Intelligence Platform*
*Design: Industrial Intelligence aesthetic · Dark Enterprise · HTML/CSS only*
