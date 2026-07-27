from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    Image,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)


OUT = Path("output/documents")
PDF = OUT / "D-SAMPADA_User_Manual_Revised.pdf"
FIGURES = Path("tmp/manual_figures")


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.drawRightString(7.5 * inch, 0.45 * inch, f"D-SAMPADA User Manual | DRDO CABS | Page {doc.page}")
    canvas.restoreState()


def para(text, style):
    return Paragraph(text, style)


def table(headers, rows, widths):
    data = [[para(h, ST["th"]) for h in headers]]
    data.extend([[para(c, ST["td"]) for c in row] for row in rows])
    t = Table(data, colWidths=widths, repeatRows=1, hAlign="CENTER")
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#D9E2F3")),
                ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#777777")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return t


def bullets(items):
    out = []
    for item in items:
        out.append(Paragraph(item, ST["bullet"], bulletText="-"))
    return out


def steps(items):
    out = []
    for i, item in enumerate(items, 1):
        out.append(Paragraph(item, ST["bullet"], bulletText=f"{i}."))
    return out


def note(title, body):
    t = Table([[para(f"<b>{title}</b><br/>{body}", ST["td"])]], colWidths=[6.25 * inch])
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F2F2F2")),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#A6A6A6")),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    return t


def figure(filename, caption):
    path = FIGURES / filename
    if not path.exists():
        return []
    img = Image(str(path))
    img.drawWidth = 6.25 * inch
    img.drawHeight = img.imageHeight * (img.drawWidth / img.imageWidth)
    if img.drawHeight > 3.4 * inch:
        img.drawHeight = 3.4 * inch
        img.drawWidth = img.imageWidth * (img.drawHeight / img.imageHeight)
    return [img, para(f"<i>{caption}</i>", ST["caption"]), Spacer(1, 4)]


styles = getSampleStyleSheet()
ST = {
    "title": ParagraphStyle("Title", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=24, leading=29, alignment=TA_CENTER, spaceAfter=16),
    "subtitle": ParagraphStyle("Subtitle", parent=styles["Normal"], fontName="Helvetica", fontSize=14, leading=18, alignment=TA_CENTER, spaceAfter=28),
    "meta": ParagraphStyle("Meta", parent=styles["Normal"], fontName="Helvetica", fontSize=10.5, leading=14, alignment=TA_CENTER),
    "h1": ParagraphStyle("H1", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=15, leading=18, spaceBefore=12, spaceAfter=6),
    "h2": ParagraphStyle("H2", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=12, leading=15, spaceBefore=8, spaceAfter=4),
    "body": ParagraphStyle("Body", parent=styles["Normal"], fontName="Helvetica", fontSize=10.5, leading=13, spaceAfter=6, alignment=TA_LEFT),
    "bullet": ParagraphStyle("Bullet", parent=styles["Normal"], fontName="Helvetica", fontSize=10.2, leading=12.8, leftIndent=24, firstLineIndent=-14, spaceAfter=3),
    "th": ParagraphStyle("TH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.4, leading=11.5),
    "td": ParagraphStyle("TD", parent=styles["Normal"], fontName="Helvetica", fontSize=9.2, leading=11.4),
    "caption": ParagraphStyle("Caption", parent=styles["Normal"], fontName="Helvetica-Oblique", fontSize=9.2, leading=11, alignment=TA_CENTER, spaceAfter=5),
}


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    doc = BaseDocTemplate(str(PDF), pagesize=letter, leftMargin=1 * inch, rightMargin=1 * inch, topMargin=0.85 * inch, bottomMargin=0.75 * inch)
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="normal")
    doc.addPageTemplates([PageTemplate(id="manual", frames=[frame], onPage=footer)])

    story = [
        Spacer(1, 1.6 * inch),
        para("D-SAMPADA", ST["title"]),
        para("IT Asset Management Platform<br/>Employee / End-User Manual", ST["subtitle"]),
        para("Organization: DRDO CABS - Centre for Airborne Systems, Bengaluru", ST["meta"]),
        para("Prepared by: Rithanya, CSE Intern", ST["meta"]),
        PageBreak(),
        para("Critical Prerequisite for Employees", ST["h1"]),
        note("Operational requirement", "You must have at least one active hardware asset assigned to your profile before you can log maintenance tickets or request inter-departmental asset transfers."),
        Spacer(1, 8),
        para("If you are a new employee, or if no equipment appears under My Assets, submit an Add Asset Request first and wait for the Administrator to approve and assign equipment to your account.", ST["body"]),
        para("1. Accessing the Portal and Logging In", ST["h1"]),
        para("Open a modern browser such as Google Chrome, Mozilla Firefox, or Microsoft Edge from an authorized workstation and enter the internal D-SAMPADA web address:", ST["body"]),
        para("<b>http://&lt;server-address&gt;:3000</b>", ST["body"]),
        para("Replace &lt;server-address&gt; with the internal IP address or domain name provided by the IT team. The address is normally available only on the organization network.", ST["body"]),
        para("Step-by-Step Login Procedure", ST["h2"]),
        *figure("fig_login.png", "Figure 1.1: D-SAMPADA system access login screen"),
        *steps(["Navigate to the application URL. The System Access login card appears.", "Enter your organizational username in the Username field.", "Enter your account password carefully in the Password field.", "Select Sign In to authenticate and open the Employee Portal Dashboard."]),
        para("Login Tips and Troubleshooting", ST["h2"]),
        *bullets(["Credentials are created and maintained by the System Administrator.", "Check that Caps Lock is disabled before entering the password.", "Self-service password reset is disabled for security compliance; contact IT if the account is locked or the password is forgotten.", "Always use Logout before leaving a shared or unattended computer."]),
        para("2. Navigating the Employee Dashboard", ST["h1"]),
        *figure("fig_dashboard.png", "Figure 2.1: Employee portal dashboard"),
        para("After login, the Employee Portal Dashboard becomes the central workspace for assigned assets, requests, issues, and notifications. Use the left sidebar to move between modules and use the dashboard counters to quickly understand pending activity.", ST["body"]),
        *bullets(["Greeting banner: Shows your username, role, assigned asset count, pending request count, and asset health summary.", "Quick action shortcuts: Provide immediate access to common tasks such as requesting an asset.", "Metric cards: Summarize My Assets, Pending Requests, and My Issues.", "Alert indicators: Highlight warranty, maintenance, approval, or transfer events requiring attention."]),
        para("3. Step-by-Step Feature Guide", ST["h1"]),
        para("3.1 Viewing Assigned Equipment - My Assets", ST["h2"]),
        para("The My Assets page lists hardware currently issued to your profile. Review this page before submitting a fault ticket or transfer request, because those workflows depend on assets already assigned to you.", ST["body"]),
        *steps(["Open Assets in the left sidebar and select My Assets.", "Review the displayed table or cards for each assigned item.", "Check the Asset Tag or ID, model and brand, department, location, and current status.", "Open an asset record to view details such as serial number, warranty date, and transfer history when available."]),
        para("3.2 Requesting New Equipment - Add Asset Request", ST["h2"]),
        para("Use Add Asset Request when you need a laptop, desktop, system component, network device, monitor, or mobile equipment for official duties.", ST["body"]),
        *steps(["Select Add Asset Request from the Assets menu, or use the dashboard shortcut.", "Choose the appropriate asset category.", "Enter a clear justification explaining the project need, expected usage, and urgency if relevant.", "Submit the request. The system generates a request ID and places the request in Pending status."]),
        note("Good justification practice", "A useful justification mentions the work requirement, the type of equipment needed, and any deadline or operational dependency. This helps the Administrator review the request faster."),
        para("3.3 Tracking Submitted Requests - My Asset Requests", ST["h2"]),
        *figure("fig_requests.png", "Figure 3.1: Submitted asset request tracking queue"),
        para("The My Asset Requests page shows current and historical requests in chronological order. Check this page before submitting duplicate requests.", ST["body"]),
        table(["Status", "Meaning", "Employee action"], [("PENDING", "The request is logged and waiting for Administrator review.", "Wait for review and monitor notifications."), ("APPROVED", "The request has been accepted and the asset will be provisioned or assigned.", "Check My Assets after assignment."), ("REJECTED", "The request was declined, usually with an administrative note.", "Review the reason and contact IT if clarification is required.")], [1.2 * inch, 3.05 * inch, 2.0 * inch]),
        para("3.4 Reporting Maintenance and Hardware Faults", ST["h2"]),
        note("Assigned asset requirement", "A maintenance ticket can be created only for an asset currently assigned to your account. If the asset dropdown is empty, request or verify asset assignment first."),
        *figure("fig_maintenance.png", "Figure 3.2: Maintenance ticket logging and status tracking"),
        para("Create a ticket as soon as an assigned device develops a fault such as boot failure, storage failure, display damage, keyboard issues, power problems, or performance disruption.", ST["body"]),
        *steps(["Open My Issues or Maintenance from the sidebar.", "In the Create New Ticket area, select the faulty asset from the Asset dropdown.", "Describe the issue clearly, including what happened, when it started, and whether the device is usable.", "Select Create Ticket. The ticket appears in the tracking table with an initial Pending status."]),
        *bullets(["Pending: Ticket received and awaiting technician assignment.", "In Progress: IT staff are inspecting or repairing the equipment.", "Awaiting Parts: Replacement components have been ordered or are pending.", "Completed or Resolved: Repair work is complete and the device can return to active use."]),
        para("3.5 Requesting an Asset Transfer", ST["h2"]),
        para("Use Transfer Request when equipment assigned to you must be handed over to another employee because of a department change, project handover, relocation, or reassignment.", ST["body"]),
        *steps(["Select Transfer Request from the Assets menu.", "Choose the asset you want to transfer.", "Select the receiving employee in the Transfer To field.", "Add notes explaining the transfer reason, then submit the request."]),
        para("The transfer remains Pending until an Administrator approves it. After approval, the asset is removed from your inventory and added to the recipient's inventory.", ST["body"]),
        para("3.6 Checking Notifications", ST["h2"]),
        *figure("fig_notifications.png", "Figure 3.4: System notification feed"),
        para("Notifications inform you when request decisions, maintenance updates, transfer approvals, or other asset events occur. Review notifications regularly to avoid missing administrative action.", ST["body"]),
        *steps(["Select Notifications from the sidebar.", "Review unread items.", "Mark individual messages as read, or use Mark All Read after review."]),
        para("3.7 Checking Profile and Account Details", ST["h2"]),
        para("The My Profile page displays your official account record. Employees can review this information, but administrative fields are locked to protect master employee data.", ST["body"]),
        *steps(["Open My Profile under Account.", "Review full name, employee ID, email, phone number, department, designation, location, and reporting manager.", "Contact the System Administrator if any locked profile information is incorrect."]),
        para("4. User Quick Reference Summary", ST["h1"]),
        table(["Goal", "Portal route", "Prerequisite or rule"], [("Access portal", "http://&lt;server-address&gt;:3000", "Use an authorized browser and valid credentials."), ("View assigned equipment", "Assets &gt; My Assets", "User must be logged in."), ("Request new hardware", "Assets &gt; Add Asset Request", "Provide a clear request justification."), ("Track request decisions", "Assets &gt; My Asset Requests", "A submitted request must exist."), ("Report faulty equipment", "Issues &gt; My Issues / Maintenance", "The asset must be assigned to your profile."), ("Hand over asset", "Assets &gt; Transfer Request", "The asset must be assigned to your profile and requires Admin approval."), ("View notifications", "Notifications", "Review updates regularly."), ("Review profile info", "Account &gt; My Profile", "Administrative corrections must be handled by IT.")], [1.8 * inch, 2.25 * inch, 2.2 * inch]),
        para("5. Troubleshooting and FAQs", ST["h1"]),
        table(["Problem or question", "Likely cause and resolution"], [("Login fails repeatedly", "Verify username and password spelling. Ensure Caps Lock is off. If the account is locked, contact IT for password reset or account unlock."), ("Asset dropdown is empty in Maintenance or Transfer", "No active hardware asset is assigned to your profile. Submit an Add Asset Request or ask IT to verify your assignment."), ("Request remains Pending for a long time", "The request is still in the Administrator review queue. Check Notifications for updates or contact IT if the request is urgent."), ("Department or designation is incorrect", "Profile fields are locked for employees. Contact the System Administrator to update the master employee record."), ("Transferred asset still appears in My Assets", "The transfer may still be pending. The inventory updates only after Administrator approval.")], [2.2 * inch, 4.05 * inch]),
        Spacer(1, 12),
        para("<b>End of User Manual</b>", ST["meta"]),
    ]
    doc.build(story)
    print(PDF)


if __name__ == "__main__":
    build()
