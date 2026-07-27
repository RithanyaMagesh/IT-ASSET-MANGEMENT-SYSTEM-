# Change Log

## v4
- **Role-gated Printable Forms**: Admin/Super Admin can upload (PDF/DOC/DOCX) and delete forms via the Employee Portal. Forms are stored in the database with upload metadata and seeded from existing PDFs on first run.
- **Personal Email (optional)**: Renamed "Email" to "Personal Email" in Add/Edit Employee forms. Field is now optional — a unique username is auto-generated from the employee ID if omitted.
- **Remove Mobile asset category**: Removed "Mobile" from the Add/Edit Asset category dropdowns. Existing Mobile assets in the database remain readable.
- **Desktop, Laptop, Server — Additional Details**: Extended the optional additional details section (IP address, MAC address, hostname, OS version, division, antivirus, USB status, admin privilege, etc.) to Desktop, Laptop, and Server asset categories. All fields are non-mandatory.
- **Monitor fields optional for Desktop**: Monitor model and serial number fields are shown but not required when adding/editing a Desktop asset. They remain required only for Workstation.
- **Removed duplicate serial number fields**: Removed redundant category-specific serial number inputs (`workstation_serial_no`, `printer_serial_no`, `usb_serial_no`) from additional details sections. Primary `serial_number` field is the single source of truth.
- **Security — tar CVE fix**: Updated transitive dependency `tar` from `7.5.20` to `7.5.22` (lockfile-only) to remediate AIKIDO-2026-48452 (medium severity). `npm audit` reports 0 vulnerabilities.
- **Startup scripts**: Added `start.sh` (macOS/Linux) and `start.bat` (Windows) for local/LAN startup without Docker.
- **Dynamic Policy Documents System**: Replaced static policy buttons with dynamic links. Admins and super-admins can upload and delete policy PDF documents directly from the portal, while employees get a clean, read-only placeholder status.
- **Maintenance Page Access Controls**: Restricted ticket status updating to admins and super-admins. Employee portal users no longer see the update controls or have access to modify maintenance ticket status. Fully enabled support for `'awaiting_parts'` ticket status.


## v3
- Added user self-service password change interface under `/profile`.
- Added administrative password reset flow under `/employee-profile` with default password and custom temporary password options.
- Added quick administrative security options under employee edit flow (`/employees/:id/edit`).
- Integrated global `must_change_password` redirection checking in authorization middleware.
- Optimized app networking size by integrating global Express gzip compression middleware.
- Accelerated sqlite query resolution by introducing index mappings on foreign key tables (`assets`, `asset_history`, `requests`, `tasks`, `notifications`).
