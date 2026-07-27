from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION_START
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor


OUT = Path("output/documents")
DOCX = OUT / "D-SAMPADA_User_Manual_Revised.docx"
FIGURES = Path("tmp/manual_figures")


def set_cell_shading(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    tc_pr.append(shd)


def set_cell_width(cell, width):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.first_child_found_in("w:tcW")
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(width))
    tc_w.set(qn("w:type"), "dxa")


def set_cell_margins(cell, top=90, start=110, bottom=90, end=110):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for m, v in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{m}"))
        if node is None:
            node = OxmlElement(f"w:{m}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(v))
        node.set(qn("w:type"), "dxa")


def set_repeat_table_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)


def add_page_number(paragraph):
    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = paragraph.add_run("D-SAMPADA User Manual | DRDO CABS | Page ")
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = "PAGE"
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_end)


def add_run(paragraph, text, bold=False, italic=False):
    run = paragraph.add_run(text)
    run.bold = bold
    run.italic = italic
    return run


def add_h1(doc, text):
    p = doc.add_paragraph(style="Heading 1")
    p.add_run(text)
    return p


def add_h2(doc, text):
    p = doc.add_paragraph(style="Heading 2")
    p.add_run(text)
    return p


def add_note(doc, title, text):
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    cell = table.cell(0, 0)
    set_cell_width(cell, 9000)
    set_cell_margins(cell, top=140, bottom=140, start=160, end=160)
    set_cell_shading(cell, "F2F2F2")
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(4)
    add_run(p, title, bold=True)
    p2 = cell.add_paragraph(text)
    p2.paragraph_format.space_after = Pt(0)


def add_figure(doc, filename, caption):
    path = FIGURES / filename
    if not path.exists():
        return
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(str(path), width=Inches(6.25))
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(8)
    run = cap.add_run(caption)
    run.italic = True


def add_bullets(doc, items):
    for item in items:
        doc.add_paragraph(item, style="List Bullet")


def add_steps(doc, items):
    for item in items:
        doc.add_paragraph(item, style="List Number")


def add_table(doc, headers, rows, widths):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    header_cells = table.rows[0].cells
    for i, h in enumerate(headers):
        set_cell_width(header_cells[i], widths[i])
        set_cell_margins(header_cells[i])
        set_cell_shading(header_cells[i], "D9E2F3")
        header_cells[i].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        run = header_cells[i].paragraphs[0].add_run(h)
        run.bold = True
    set_repeat_table_header(table.rows[0])
    for row in rows:
        cells = table.add_row().cells
        for i, value in enumerate(row):
            set_cell_width(cells[i], widths[i])
            set_cell_margins(cells[i])
            cells[i].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            cells[i].paragraphs[0].add_run(value)
    doc.add_paragraph()
    return table


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    doc = Document()

    section = doc.sections[0]
    section.top_margin = Inches(1)
    section.bottom_margin = Inches(0.8)
    section.left_margin = Inches(1)
    section.right_margin = Inches(1)

    styles = doc.styles
    normal = styles["Normal"]
    normal.font.name = "Arial"
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Arial")
    normal.font.size = Pt(10.5)
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.08

    for name, size, before, after in [
        ("Heading 1", 15, 12, 6),
        ("Heading 2", 12, 8, 4),
        ("Heading 3", 11, 6, 3),
    ]:
        s = styles[name]
        s.font.name = "Arial"
        s._element.rPr.rFonts.set(qn("w:eastAsia"), "Arial")
        s.font.size = Pt(size)
        s.font.bold = True
        s.font.color.rgb = RGBColor(0, 0, 0)
        s.paragraph_format.space_before = Pt(before)
        s.paragraph_format.space_after = Pt(after)

    for list_style in ["List Bullet", "List Number"]:
        s = styles[list_style]
        s.font.name = "Arial"
        s._element.rPr.rFonts.set(qn("w:eastAsia"), "Arial")
        s.font.size = Pt(10.5)
        s.paragraph_format.space_after = Pt(4)

    footer = section.footer.paragraphs[0]
    add_page_number(footer)

    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title.paragraph_format.space_before = Pt(150)
    title.paragraph_format.space_after = Pt(18)
    r = title.add_run("D-SAMPADA")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(24)

    subtitle = doc.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle.paragraph_format.space_after = Pt(36)
    add_run(subtitle, "IT Asset Management Platform", bold=True)
    subtitle.add_run("\nEmployee / End-User Manual")

    meta = doc.add_paragraph()
    meta.alignment = WD_ALIGN_PARAGRAPH.CENTER
    meta.paragraph_format.space_after = Pt(4)
    meta.add_run("Organization: DRDO CABS - Centre for Airborne Systems, Bengaluru")
    meta2 = doc.add_paragraph()
    meta2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    meta2.add_run("Prepared by: Rithanya, CSE Intern")

    doc.add_page_break()

    add_h1(doc, "Critical Prerequisite for Employees")
    add_note(
        doc,
        "Operational requirement",
        "You must have at least one active hardware asset assigned to your profile before you can log maintenance tickets or request inter-departmental asset transfers.",
    )
    doc.add_paragraph(
        "If you are a new employee, or if no equipment appears under My Assets, the maintenance and transfer forms may not show selectable assets. In that case, submit an Add Asset Request first and wait for the Administrator to approve and assign equipment to your account."
    )

    add_h1(doc, "1. Accessing the Portal and Logging In")
    doc.add_paragraph(
        "Open a modern browser such as Google Chrome, Mozilla Firefox, or Microsoft Edge from an authorized workstation and enter the internal D-SAMPADA web address:"
    )
    p = doc.add_paragraph()
    add_run(p, "http://<server-address>:3000", bold=True)
    doc.add_paragraph(
        "Replace <server-address> with the internal IP address or domain name provided by the IT team. The address is normally available only on the organization network."
    )
    add_h2(doc, "Step-by-Step Login Procedure")
    add_figure(doc, "fig_login.png", "Figure 1.1: D-SAMPADA system access login screen")
    add_steps(
        doc,
        [
            "Navigate to the application URL. The System Access login card appears.",
            "Enter your organizational username in the Username field.",
            "Enter your account password carefully in the Password field.",
            "Select Sign In to authenticate and open the Employee Portal Dashboard.",
        ],
    )
    add_h2(doc, "Login Tips and Troubleshooting")
    add_bullets(
        doc,
        [
            "Credentials are created and maintained by the System Administrator.",
            "Check that Caps Lock is disabled before entering the password.",
            "Self-service password reset is disabled for security compliance; contact IT if the account is locked or the password is forgotten.",
            "Always use Logout before leaving a shared or unattended computer.",
        ],
    )

    add_h1(doc, "2. Navigating the Employee Dashboard")
    add_figure(doc, "fig_dashboard.png", "Figure 2.1: Employee portal dashboard")
    doc.add_paragraph(
        "After login, the Employee Portal Dashboard becomes the central workspace for assigned assets, requests, issues, and notifications. Use the left sidebar to move between modules and use the dashboard counters to quickly understand pending activity."
    )
    add_bullets(
        doc,
        [
            "Greeting banner: Shows your username, role, assigned asset count, pending request count, and asset health summary.",
            "Quick action shortcuts: Provide immediate access to common tasks such as requesting an asset.",
            "Metric cards: Summarize My Assets, Pending Requests, and My Issues.",
            "Alert indicators: Highlight warranty, maintenance, approval, or transfer events requiring attention.",
        ],
    )

    add_h1(doc, "3. Step-by-Step Feature Guide")
    add_h2(doc, "3.1 Viewing Assigned Equipment - My Assets")
    doc.add_paragraph(
        "The My Assets page lists hardware currently issued to your profile. Review this page before submitting a fault ticket or transfer request, because those workflows depend on assets already assigned to you."
    )
    add_steps(
        doc,
        [
            "Open Assets in the left sidebar and select My Assets.",
            "Review the displayed table or cards for each assigned item.",
            "Check the Asset Tag or ID, model and brand, department, location, and current status.",
            "Open an asset record to view details such as serial number, warranty date, and transfer history when available.",
        ],
    )

    add_h2(doc, "3.2 Requesting New Equipment - Add Asset Request")
    doc.add_paragraph(
        "Use Add Asset Request when you need a laptop, desktop, system component, network device, monitor, or mobile equipment for official duties."
    )
    add_steps(
        doc,
        [
            "Select Add Asset Request from the Assets menu, or use the dashboard shortcut.",
            "Choose the appropriate asset category.",
            "Enter a clear justification explaining the project need, expected usage, and urgency if relevant.",
            "Submit the request. The system generates a request ID and places the request in Pending status.",
        ],
    )
    add_note(
        doc,
        "Good justification practice",
        "A useful justification mentions the work requirement, the type of equipment needed, and any deadline or operational dependency. This helps the Administrator review the request faster.",
    )

    add_h2(doc, "3.3 Tracking Submitted Requests - My Asset Requests")
    add_figure(doc, "fig_requests.png", "Figure 3.1: Submitted asset request tracking queue")
    doc.add_paragraph(
        "The My Asset Requests page shows current and historical requests in chronological order. Check this page before submitting duplicate requests."
    )
    add_table(
        doc,
        ["Status", "Meaning", "Employee action"],
        [
            ("PENDING", "The request is logged and waiting for Administrator review.", "Wait for review and monitor notifications."),
            ("APPROVED", "The request has been accepted and the asset will be provisioned or assigned.", "Check My Assets after assignment."),
            ("REJECTED", "The request was declined, usually with an administrative note.", "Review the reason and contact IT if clarification is required."),
        ],
        [1700, 4300, 3000],
    )

    add_h2(doc, "3.4 Reporting Maintenance and Hardware Faults")
    add_note(
        doc,
        "Assigned asset requirement",
        "A maintenance ticket can be created only for an asset currently assigned to your account. If the asset dropdown is empty, request or verify asset assignment first.",
    )
    add_figure(doc, "fig_maintenance.png", "Figure 3.2: Maintenance ticket logging and status tracking")
    doc.add_paragraph(
        "Create a ticket as soon as an assigned device develops a fault such as boot failure, storage failure, display damage, keyboard issues, power problems, or performance disruption."
    )
    add_steps(
        doc,
        [
            "Open My Issues or Maintenance from the sidebar.",
            "In the Create New Ticket area, select the faulty asset from the Asset dropdown.",
            "Describe the issue clearly, including what happened, when it started, and whether the device is usable.",
            "Select Create Ticket. The ticket appears in the tracking table with an initial Pending status.",
        ],
    )
    add_bullets(
        doc,
        [
            "Pending: Ticket received and awaiting technician assignment.",
            "In Progress: IT staff are inspecting or repairing the equipment.",
            "Awaiting Parts: Replacement components have been ordered or are pending.",
            "Completed or Resolved: Repair work is complete and the device can return to active use.",
        ],
    )

    add_h2(doc, "3.5 Requesting an Asset Transfer")
    add_figure(doc, "fig_transfer.png", "Figure 3.3: Asset transfer request screen")
    doc.add_paragraph(
        "Use Transfer Request when equipment assigned to you must be handed over to another employee because of a department change, project handover, relocation, or reassignment."
    )
    add_steps(
        doc,
        [
            "Select Transfer Request from the Assets menu.",
            "Choose the asset you want to transfer.",
            "Select the receiving employee in the Transfer To field.",
            "Add notes explaining the transfer reason, then submit the request.",
        ],
    )
    doc.add_paragraph(
        "The transfer remains Pending until an Administrator approves it. After approval, the asset is removed from your inventory and added to the recipient's inventory."
    )

    add_h2(doc, "3.6 Checking Notifications")
    add_figure(doc, "fig_notifications.png", "Figure 3.4: System notification feed")
    doc.add_paragraph(
        "Notifications inform you when request decisions, maintenance updates, transfer approvals, or other asset events occur. Review notifications regularly to avoid missing administrative action."
    )
    add_steps(doc, ["Select Notifications from the sidebar.", "Review unread items.", "Mark individual messages as read, or use Mark All Read after review."])

    add_h2(doc, "3.7 Checking Profile and Account Details")
    doc.add_paragraph(
        "The My Profile page displays your official account record. Employees can review this information, but administrative fields are locked to protect master employee data."
    )
    add_steps(
        doc,
        [
            "Open My Profile under Account.",
            "Review full name, employee ID, DRONA ID, phone number, department, designation, location, and reporting manager.",
            "Contact the System Administrator if any locked profile information is incorrect.",
        ],
    )

    add_h1(doc, "4. User Quick Reference Summary")
    add_table(
        doc,
        ["Goal", "Portal route", "Prerequisite or rule"],
        [
            ("Access portal", "http://<server-address>:3000", "Use an authorized browser and valid credentials."),
            ("View assigned equipment", "Assets > My Assets", "User must be logged in."),
            ("Request new hardware", "Assets > Add Asset Request", "Provide a clear request justification."),
            ("Track request decisions", "Assets > My Asset Requests", "A submitted request must exist."),
            ("Report faulty equipment", "Issues > My Issues / Maintenance", "The asset must be assigned to your profile."),
            ("Hand over asset", "Assets > Transfer Request", "The asset must be assigned to your profile and requires Admin approval."),
            ("View notifications", "Notifications", "Review updates regularly."),
            ("Review profile info", "Account > My Profile", "Administrative corrections must be handled by IT."),
        ],
        [2700, 3400, 2900],
    )

    add_h1(doc, "5. Troubleshooting and FAQs")
    add_table(
        doc,
        ["Problem or question", "Likely cause and resolution"],
        [
            ("Login fails repeatedly", "Verify username and password spelling. Ensure Caps Lock is off. If the account is locked, contact IT for password reset or account unlock."),
            ("Asset dropdown is empty in Maintenance or Transfer", "No active hardware asset is assigned to your profile. Submit an Add Asset Request or ask IT to verify your assignment."),
            ("Request remains Pending for a long time", "The request is still in the Administrator review queue. Check Notifications for updates or contact IT if the request is urgent."),
            ("Department or designation is incorrect", "Profile fields are locked for employees. Contact the System Administrator to update the master employee record."),
            ("Transferred asset still appears in My Assets", "The transfer may still be pending. The inventory updates only after Administrator approval."),
        ],
        [3100, 5900],
    )

    doc.add_paragraph()
    closing = doc.add_paragraph()
    closing.alignment = WD_ALIGN_PARAGRAPH.CENTER
    add_run(closing, "End of User Manual", bold=True)

    doc.save(DOCX)
    text = "\n".join(p.text for p in Document(DOCX).paragraphs)
    banned = ["Cognix", "⚠", "⚠️"]
    found = [word for word in banned if word in text]
    if found:
        raise RuntimeError(f"Banned term(s) found in final manual: {found}")
    print(DOCX)


if __name__ == "__main__":
    build()
