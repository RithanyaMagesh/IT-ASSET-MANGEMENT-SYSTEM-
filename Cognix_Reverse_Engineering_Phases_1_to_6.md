# Cognix Asset Management System

## Reverse Engineering & Technical Analysis (Phases 1--6)

> **Purpose**
>
> This document consolidates the reverse-engineering work carried out
> across six analysis phases. It is intended as an internal engineering
> reference and as the foundation for writing a formal internship
> report. It summarizes the architecture, technology stack, workflows,
> database design, security posture, deployment model, and engineering
> assessment.
>
> **Important Scope Note**
>
> This is **not** the final 70--80 page internship report. A report of
> that size requires screenshots, ER diagrams, sequence diagrams,
> architecture figures, literature review, background theory, testing
> evidence, UI walkthroughs, code references, and formatted chapters.
> This markdown captures the technical understanding established so far
> and serves as the blueprint for that larger document.

------------------------------------------------------------------------

# Table of Contents

1.  Executive Summary
2.  Phase 1 -- Repository & System Architecture
3.  Phase 2 -- Database & Core Modules
4.  Phase 3 -- Authentication, Middleware & Authorization
5.  Phase 4 -- Asset Lifecycle & Business Workflows
6.  Phase 5 -- Dashboard, Reporting & Data Pipeline
7.  Phase 6 -- Deployment, Security & Production Readiness
8.  Engineering Strengths
9.  Technical Debt
10. Recommended Roadmap
11. Appendix -- System Overview

------------------------------------------------------------------------

# Executive Summary

Cognix is a server-rendered enterprise IT Asset Management (ITAM)
platform with elements of IT Service Management (ITSM). Rather than
functioning as a simple CRUD inventory application, it models complete
asset lifecycles including procurement, assignment, transfer,
maintenance, archival, reporting, notifications, and employee service
requests.

Technology stack: - Node.js - Express - SQLite - JWT authentication -
Nunjucks templates - Docker - XLSX import/export - Playwright

Major business domains: - Asset inventory - Employee management -
Assignment and transfers - Maintenance - Requests and approvals -
Notifications - Reporting - Audit history - Import/export

------------------------------------------------------------------------

# Phase 1 -- Repository & System Architecture

## Repository Structure

The repository contains a monolithic Express application organized into
backend source, templates, static assets, documentation, scripts, tests,
screenshots, and persistent data.

Key directories: - src/ - templates/ - static/ - docs/ - scripts/ -
data/ - test/ - screenshots/

Configuration: - Dockerfile - compose.yml - package.json - README.md -
.env.example

## Technology Stack

Backend: - Express 5 - SQLite - bcrypt - JWT - cookie-parser - multer -
xlsx

Presentation: - Nunjucks

Deployment: - Docker - Docker Compose

## High-Level Architecture

Browser → Nunjucks → Express → Business Logic → SQLite

The architecture is layered but largely implemented inside a central
server file.

## Route Groups

Authentication: - Login - Logout

Assets: - CRUD - Assignment - Archive - Import/export

Employees: - CRUD - Profiles

Maintenance

Transfers

Notifications

Reports

Portal

Dashboard APIs

------------------------------------------------------------------------

# Phase 2 -- Database & Core Modules

## Database

Major tables: - users - employees - assets - asset_archive -
asset_history - transfers - maintenance - requests - approvals -
notifications - tasks

## Entity Relationships

Users authenticate employees.

Employees own assets.

Assets generate history.

Transfers record ownership changes.

Maintenance tracks repair lifecycle.

Approvals govern requests.

Notifications inform users.

## Assets

Stores lifecycle metadata including: - Asset tag - Serial number -
Purchase details - Warranty - Vendor - Status - Assignment - Department

## Asset History

Acts as an immutable audit log.

Typical events: - Created - Updated - Assigned - Returned - Reassigned -
Imported - Archived - Maintenance

## Archive

Assets are archived instead of deleted, preserving traceability.

------------------------------------------------------------------------

# Phase 3 -- Authentication, Middleware & Authorization

## Authentication Flow

Login → Validate user → Generate JWT → Store cookie → Protected requests

JWT payload contains user identifier and role.

## Middleware

Request → Cookie parser → Authentication → JWT verification → Database
lookup → req.user → Authorization → Route

## Authorization

Roles: - Employee - Admin - Super Admin

Role middleware restricts administrative endpoints.

## Session Characteristics

-   Stateless JWT
-   Cookie-based transport
-   Automatic invalid-token cleanup

## Security Observations

Positive: - JWT - Parameterized SQL - Role middleware

Further production hardening recommended: - CSRF protection - Rate
limiting - Secure cookie attributes - Helmet - Structured logging

------------------------------------------------------------------------

# Phase 4 -- Asset Lifecycle & Business Workflows

## Lifecycle

New → Available → Assigned → Maintenance → Transfer → Returned → Archive

Alternative state: Lost/Stolen

## Asset Creation

Validation → Insert asset → Insert history → Commit transaction

## Assignment

Verify availability → Update owner → Update status → Create history →
Record transfer

Concurrency protection prevents duplicate assignment.

## Transfers

Pending → Approval → Owner update → History

## Maintenance

Ticket creation → Asset unavailable → Repair → Completion → Restore
state

## Import Workflow

Excel → Validation → Pending → Approval → Asset creation → History

## Employee Offboarding

Deactivate employee → Recover assigned assets → Return inventory →
Preserve audit trail

------------------------------------------------------------------------

# Phase 5 -- Dashboard, Reporting & Data Pipeline

## Dashboard APIs

Separate endpoints provide: - Statistics - Warranty - Events -
Navigation counters

## Reporting

Dynamic reports generated directly from operational database state.

## Notifications

Persistent database-backed notifications.

Lifecycle: Business event → Notification → User login → Read

## Event Feed

Powered by asset history.

## Import

Validation layers: - File - Schema - Business rules - Database

## Export

Database → XLSX → Download

------------------------------------------------------------------------

# Phase 6 -- Deployment, Security & Production Readiness

## Deployment

Dockerized monolith.

Container → Express → SQLite

## Environment

Configuration externalized through environment variables.

## Database

SQLite appropriate for prototypes and SMEs.

Migration target: PostgreSQL.

## Transactions

Critical workflows execute atomically.

## Logging

Current: console.log

Recommended: Pino or Winston.

## Testing

Playwright present.

Recommended additions: - Unit tests - API tests - Integration tests

## Security

Strengths: - Parameterized SQL - JWT - Role-based authorization

Recommendations: - CSRF - Helmet - Rate limiting - Secure cookies -
Expanded security testing

------------------------------------------------------------------------

# Engineering Strengths

-   Lifecycle-driven asset management
-   Comprehensive audit trail
-   Transactional workflows
-   Archive instead of delete
-   Modular dashboard APIs
-   Import approval process
-   Persistent notifications
-   Docker deployment

# Technical Debt

-   Large server.js
-   Tight coupling of routing and business logic
-   SQLite scalability
-   Limited modularization
-   Additional production hardening needed

# Recommended Roadmap

Short term: - Split controllers/services - Improve testing - Harden
authentication

Medium term: - PostgreSQL - Structured logging - RBAC permissions

Long term: - Horizontal scalability - API-first architecture - Optional
frontend separation

# Appendix -- Overall Architecture

Browser → Express → Authentication → Business Logic → Assets / Employees
/ Requests / Maintenance / Reporting → SQLite
