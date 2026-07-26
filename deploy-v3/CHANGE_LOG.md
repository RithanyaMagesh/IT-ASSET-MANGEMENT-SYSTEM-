# Change Log

## v3
- Added user self-service password change interface under `/profile`.
- Added administrative password reset flow under `/employee-profile` with default password and custom temporary password options.
- Added quick administrative security options under employee edit flow (`/employees/:id/edit`).
- Integrated global `must_change_password` redirection checking in authorization middleware.
- Optimized app networking size by integrating global Express gzip compression middleware.
- Accelerated sqlite query resolution by introducing index mappings on foreign key tables (`assets`, `asset_history`, `requests`, `tasks`, `notifications`).
