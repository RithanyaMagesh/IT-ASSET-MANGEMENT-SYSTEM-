# Relational Auth & Employee Import Plan

## Goal

Keep authentication separate from the Excel employee import while using the imported workbook to populate the asset database with employee identity data.

## Design Decision

The employee import workbook is a data source, not an auth source.

- `pis_pin` is an imported identifier, not a password.
- The import flow must never create or overwrite passwords.
- The import flow must never invent login credentials for imported rows.
- If an employee needs access, that access must come from an existing auth record or a separate auth onboarding flow.
- The asset database remains the system of record for employee-to-asset relationships.

## Core Rules

1. The Excel file is read-only.
2. `employeeId` maps to the internal employee identity key used by the asset database.
3. `pis_pin` is not a password.
4. Passwords stay in the auth layer, not in the employee import sheet.
5. Employee import must not rewrite authentication secrets.
6. Admin, super_admin, and employee access should continue to resolve through the existing login/auth system.

## Data Model

### Employees

Keep the internal employee row in the asset database and extend it with imported identity fields:

- `employee_no`
- `title`
- `full_name` or existing `name`
- `gender`
- `ext`
- `dob`
- `email`
- `mobile`
- `pis_pin` as a non-secret identifier
- `group_number`
- `division_number`
- `drona_id`
- `gov_id`

If the current schema already uses `name`, map `fullName` to `name`.

### Auth

Keep credentials in the auth tables already used by the website.

- Do not store `pis_pin` as a password.
- Do not generate passwords from the Excel import.
- Do not update `users.password` from employee import data.
- Do not create auth secrets from workbook values.
- Do not treat imported identity fields as proof of authentication by themselves.

## Import Flow

### Employee Import

1. Read the Excel workbook.
2. Normalize column names.
3. Match the row to an existing employee by `employeeId` / `employee_no`.
4. If no match exists, create or update only the employee record.
5. Store `pis_pin` only as employee metadata if needed.
6. Preserve existing auth records unchanged.
7. Do not change user passwords.
8. If the imported row has no linked auth account, flag it for admin follow-up instead of synthesizing one.

### Validation

- Require `employeeId`, `email`, and `fullName`.
- Keep duplicate handling for `email`, `employee_no`, `drona_id`, and `gov_id`.
- Skip conflicting rows instead of partially mutating them.

## Login Behavior

### Authentication Source

Login should continue to authenticate against the website's auth layer.

If a separate login workbook exists, it should be handled as a separate auth sync path, not by the employee import route.

### Identifier Resolution

Allow login to resolve from the supported identifiers already present in the system:

- username
- employee number
- email
- `drona_id`
- `gov_id`
- `pis_pin` if it is being used as an identifier, not as a secret

### Role Routing

After authentication, route users based on their role:

- `employee` -> employee portal
- `admin` -> admin dashboard
- `super_admin` -> super admin dashboard

## Asset Ownership

Asset records should continue to reference internal employee rows, not the Excel file directly.

- `employeeId` / `employee_no` is the lookup key.
- Asset foreign keys should continue to point to the internal employee primary key.
- All asset operations should read from the asset database after login.
- Login must resolve the user first, then derive the employee linkage from the database.

## UI

### Employee Directory

- Keep the import button and modal.
- Display import results and schema warnings.
- Make it clear the file is for employee sync, not for password setup.

### Employee Profile

- Show imported employee metadata such as `employee_no`, `pis_pin`, `drona_id`, `gov_id`, `title`, `gender`, `dob`, `mobile`, `group_number`, and `division_number`.

## Out of Scope

- Changing the source Excel format.
- Using `pis_pin` as a password.
- Rebuilding authentication around the import workbook.
- Moving asset data out of the current asset database.
- Auto-creating credentials from employee import rows.

## Verification

1. Import rows update employee data without changing passwords.
2. Existing auth users continue to log in unchanged.
3. `employeeId` maps correctly to internal asset ownership.
4. `pis_pin` is stored only as an identifier if present.
5. Admin and employee portals still resolve from role and employee linkage.
