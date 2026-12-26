//! Files an agent cannot open by itself, made readable. The Board's agent may read a file and nothing
//! else: Claude's Read tool turns Office files down, and a command to unpack one is declined. So
//! Lotus takes the text out and hands over that. The user's own file is never changed.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use calamine::{Data, Reader as _};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;

use super::attachments::{Attachment, AttachmentKind};

/// The most an Office file may be.
const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
/// The most one part of it may be once unpacked.
const MAX_PART_BYTES: u64 = 64 * 1024 * 1024;
/// The most text handed over. Claude's Read takes a file of up to 256 KB.
const MAX_TEXT_BYTES: usize = 200 * 1024;
/// Claude's Read cuts a line after 2,000 characters.
const MAX_LINE_CHARS: usize = 1500;

type Zip = zip::ZipArchive<BufReader<File>>;

enum Office {
    Word,
    Slides,
    Sheet,
}

fn office_of(name: &str) -> Option<Office> {
    match Path::new(name).extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "docx" | "docm" => Some(Office::Word),
        "pptx" | "pptm" => Some(Office::Slides),
        "xlsx" | "xlsm" | "xlsb" | "xls" | "ods" => Some(Office::Sheet),
        _ => None,
    }
}

/// `for_reading`, with the new file kept beside what was pasted into the thread. It goes with the chat.
pub fn for_thread(thread_id: &str, attachment: Attachment) -> Result<Attachment, String> {
    if uuid::Uuid::parse_str(thread_id).is_err() {
        return Err(format!("unknown thread {thread_id}"));
    }
    for_reading(&crate::paths::lotus_state_dir().join("chat-attachments").join(thread_id), attachment)
}

/// The attachment as an agent that may only read can open it: the text of an Office file, or a copy
/// under a plain name when the path has `( ) *` (Claude's read rule cannot name those, so the read
/// would be asked for and declined). New files go in `dir`; anything else comes back as it was.
pub fn for_reading(dir: &Path, attachment: Attachment) -> Result<Attachment, String> {
    if attachment.kind == AttachmentKind::Image {
        return Ok(attachment);
    }
    let source = Path::new(&attachment.path);
    let office = office_of(&attachment.path);
    if office.is_none() && !attachment.path.contains(['(', ')', '*']) {
        return Ok(attachment);
    }
    let name = &attachment.name;
    let size = std::fs::metadata(source).map_err(|_| format!("{name} is no longer there"))?.len();
    if size > MAX_FILE_BYTES {
        return Err(format!("{name} is too large; this kind of file goes up to 50 MB"));
    }
    let extension = source.extension().and_then(|e| e.to_str()).unwrap_or("txt");
    let target = dir.join(format!(
        "{}-{}.{}",
        &uuid::Uuid::new_v4().to_string()[..8],
        plain_name(source),
        if office.is_some() { "md" } else { extension },
    ));
    let write = |e: std::io::Error| format!("write {}: {e}", target.display());
    std::fs::create_dir_all(dir).map_err(write)?;
    if let Some(office) = office {
        let text = match office {
            Office::Word => word(source),
            Office::Slides => slides(source),
            Office::Sheet => sheets(source),
        }
        .map_err(|_| format!("{name} could not be opened. It may have a password, or be damaged. Save it as PDF and send that"))?;
        if text.is_empty() {
            return Err(format!("{name} has no text in it. Save it as PDF and send that"));
        }
        std::fs::write(&target, left_out(source) + &text).map_err(write)?;
    } else {
        std::fs::copy(source, &target).map_err(write)?;
    }
    let size_bytes = std::fs::metadata(&target).ok().map(|m| m.len());
    Ok(Attachment { path: target.display().to_string(), mime_type: None, size_bytes, ..attachment })
}

/// A first line that says what the text does not have, so the agent can tell the user.
fn left_out(path: &Path) -> String {
    let count = open(path).map_or(0, |zip| {
        zip.file_names()
            .filter(|n| n.contains("/media/") || n.starts_with("Pictures/") || (n.contains("/charts/chart") && n.ends_with(".xml")))
            .count()
    });
    if count == 0 {
        return String::new();
    }
    format!("[This is only the text of the file. Pictures and charts left out: {count}.]\n\n")
}

fn plain_name(path: &Path) -> String {
    let stem = path.file_stem().map(|s| s.to_string_lossy()).unwrap_or_default();
    let plain: String = stem.chars().take(60).map(|c| if c.is_alphanumeric() || c == '_' { c } else { '-' }).collect();
    plain.trim_matches('-').to_string()
}

/// The text so far, up to `MAX_TEXT_BYTES`.
#[derive(Default)]
struct Text {
    out: String,
    full: bool,
}

impl Text {
    fn line(&mut self, line: &str) {
        if self.full {
            return;
        }
        if self.out.len() + line.len() > MAX_TEXT_BYTES {
            self.full = true;
            self.out.push_str("\n[The file goes on. The rest was left out because it is too long.]\n");
            return;
        }
        self.out.push_str(line);
        self.out.push('\n');
    }

    /// A paragraph, over several lines when it is very long.
    fn paragraph(&mut self, text: &str) {
        let mut line = String::new();
        let mut chars = 0;
        for word in text.split(' ') {
            let count = word.chars().count() + 1;
            if chars > 0 && chars + count > MAX_LINE_CHARS {
                self.line(line.trim_end());
                line.clear();
                chars = 0;
            }
            line.push_str(word);
            line.push(' ');
            chars += count;
        }
        self.line(line.trim_end());
    }
}

fn part(zip: &mut Zip, name: &str) -> Result<String, String> {
    let file = zip.by_name(name).map_err(|e| format!("{name}: {e}"))?;
    let mut bytes = Vec::new();
    file.take(MAX_PART_BYTES).read_to_end(&mut bytes).map_err(|e| format!("{name}: {e}"))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn open(path: &Path) -> Result<Zip, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    zip::ZipArchive::new(BufReader::new(file)).map_err(|e| e.to_string())
}

/// An attribute by its full name ("w:val", "r:id").
fn attribute(e: &BytesStart, name: &str) -> Option<String> {
    let value = e.try_get_attribute(name).ok()??;
    let value = std::str::from_utf8(&value.value).ok()?;
    quick_xml::escape::unescape(value).ok().map(|v| v.into_owned())
}

/// Calls `on` for each opening tag, with its name without the prefix.
fn each_tag(xml: &str, mut on: impl FnMut(&[u8], &BytesStart)) -> Result<(), String> {
    let mut reader = Reader::from_str(xml);
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            Event::Start(e) | Event::Empty(e) => on(e.local_name().as_ref(), &e),
            Event::Eof => return Ok(()),
            _ => {}
        }
    }
}

fn word(path: &Path) -> Result<String, String> {
    let mut zip = open(path)?;
    // A style's id is in the language Word ran in; its name is always the English one.
    let mut headings = HashMap::new();
    if let Ok(styles) = part(&mut zip, "word/styles.xml") {
        let mut id = String::new();
        each_tag(&styles, |tag, e| match tag {
            b"style" => id = attribute(e, "w:styleId").unwrap_or_default(),
            b"name" => {
                let name = attribute(e, "w:val").unwrap_or_default().to_ascii_lowercase();
                let level = if name == "title" { Some(1) } else { name.strip_prefix("heading ").and_then(|n| n.parse().ok()) };
                if let Some(level) = level {
                    headings.insert(id.clone(), level);
                }
            }
            _ => {}
        })?;
    }
    let mut text = Text::default();
    body(&part(&mut zip, "word/document.xml")?, &headings, &mut text)?;
    Ok(text.out.trim().to_string())
}

fn slides(path: &Path) -> Result<String, String> {
    let mut zip = open(path)?;
    let mut targets = HashMap::new();
    each_tag(&part(&mut zip, "ppt/_rels/presentation.xml.rels")?, |tag, e| {
        if tag == b"Relationship" {
            if let (Some(id), Some(target)) = (attribute(e, "Id"), attribute(e, "Target")) {
                targets.insert(id, target);
            }
        }
    })?;
    // The files are numbered as they were made; the order they are shown in is here.
    let mut order = Vec::new();
    each_tag(&part(&mut zip, "ppt/presentation.xml")?, |tag, e| {
        if tag == b"sldId" {
            order.extend(attribute(e, "r:id").and_then(|id| targets.get(&id).cloned()));
        }
    })?;
    let mut text = Text::default();
    let mut any = false;
    for (i, target) in order.iter().enumerate() {
        let name = target.strip_prefix('/').map_or_else(|| format!("ppt/{target}"), str::to_string);
        let mut slide = Text::default();
        body(&part(&mut zip, &name)?, &HashMap::new(), &mut slide)?;
        any |= !slide.out.trim().is_empty();
        text.line(&format!("\n## Slide {}\n", i + 1));
        for line in slide.out.trim().lines() {
            text.line(line);
        }
    }
    Ok(if any { text.out.trim().to_string() } else { String::new() })
}

/// The words of a Word document or a slide: both have paragraphs (`p`) of runs (`r`) of text (`t`),
/// and tables (`tbl`, `tr`, `tc`), under different prefixes.
#[derive(Default)]
struct Body {
    paragraph: String,
    heading: usize,
    list: Option<usize>,
    in_text: bool,
    in_properties: bool,
    /// Inside a slide's title box.
    title: bool,
    /// The same words again, for programs that cannot show the first form.
    fallback: usize,
    table: usize,
    row: Vec<String>,
    cell: String,
    rows: usize,
}

impl Body {
    fn open(&mut self, e: &BytesStart, headings: &HashMap<String, usize>) {
        match e.local_name().as_ref() {
            b"Fallback" => self.fallback += 1,
            b"p" => {
                self.paragraph.clear();
                self.heading = if self.title { 3 } else { 0 };
                self.list = None;
            }
            b"pPr" => self.in_properties = true,
            b"t" => self.in_text = true,
            b"tbl" => {
                self.table += 1;
                if self.table == 1 {
                    self.rows = 0;
                }
            }
            b"tr" if self.table == 1 => self.row.clear(),
            b"tc" if self.table == 1 => self.cell.clear(),
            _ => self.empty(e, headings),
        }
    }

    /// A tag that holds nothing, or whose content does not matter.
    fn empty(&mut self, e: &BytesStart, headings: &HashMap<String, usize>) {
        match e.local_name().as_ref() {
            b"pStyle" => self.heading = attribute(e, "w:val").and_then(|id| headings.get(&id).copied()).unwrap_or(0),
            b"ilvl" => self.list = attribute(e, "w:val").and_then(|v| v.parse().ok()),
            b"numId" if attribute(e, "w:val").as_deref() == Some("0") => self.list = None,
            b"ph" => self.title = attribute(e, "type").is_some_and(|t| t == "title" || t == "ctrTitle"),
            // `tab` in the properties is a tab stop, not a tab.
            b"tab" | b"br" | b"cr" if !self.in_properties => self.paragraph.push(' '),
            _ => {}
        }
    }

    fn close(&mut self, name: &[u8], text: &mut Text) {
        match name {
            b"Fallback" => self.fallback = self.fallback.saturating_sub(1),
            b"pPr" => self.in_properties = false,
            b"t" => self.in_text = false,
            b"sp" => self.title = false,
            b"p" => {
                let words = self.paragraph.trim();
                if words.is_empty() {
                } else if self.table > 0 {
                    if !self.cell.is_empty() {
                        self.cell.push_str(" / ");
                    }
                    self.cell.push_str(words);
                } else if self.heading > 0 {
                    text.line(&format!("\n{} {words}\n", "#".repeat(self.heading.min(6))));
                } else if let Some(level) = self.list {
                    text.paragraph(&format!("{}- {words}", "  ".repeat(level.min(8))));
                } else {
                    text.paragraph(words);
                }
                self.paragraph.clear();
            }
            b"tc" if self.table == 1 => self.row.push(std::mem::take(&mut self.cell).replace('|', "\\|")),
            b"tr" if self.table == 1 => {
                text.line(&format!("| {} |", self.row.join(" | ")));
                self.rows += 1;
                if self.rows == 1 {
                    text.line(&format!("|{}", " --- |".repeat(self.row.len())));
                }
            }
            b"tbl" => {
                self.table = self.table.saturating_sub(1);
                if self.table == 0 {
                    text.line("");
                }
            }
            _ => {}
        }
    }
}

fn body(xml: &str, headings: &HashMap<String, usize>, text: &mut Text) -> Result<(), String> {
    let mut reader = Reader::from_str(xml);
    let mut state = Body::default();
    while !text.full {
        match reader.read_event().map_err(|e| e.to_string())? {
            Event::Eof => break,
            Event::End(e) if state.fallback == 0 || e.local_name().as_ref() == b"Fallback" => state.close(e.local_name().as_ref(), text),
            Event::Start(e) if state.fallback == 0 || e.local_name().as_ref() == b"Fallback" => state.open(&e, headings),
            _ if state.fallback > 0 => {}
            Event::Empty(e) => state.empty(&e, headings),
            Event::Text(e) if state.in_text => state.paragraph.push_str(&e.decode().map_err(|e| e.to_string())?),
            // `&amp;` and the like come on their own.
            Event::GeneralRef(e) if state.in_text => {
                if let Ok(Some(c)) = e.resolve_char_ref() {
                    state.paragraph.push(c);
                } else if let Some(s) = e.decode().ok().and_then(|name| quick_xml::escape::resolve_predefined_entity(&name)) {
                    state.paragraph.push_str(s);
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn sheets(path: &Path) -> Result<String, String> {
    let mut book = calamine::open_workbook_auto(path).map_err(|e| e.to_string())?;
    let mut text = Text::default();
    let mut any = false;
    for name in book.sheet_names() {
        // A sheet that holds only a chart has no cells.
        let Ok(range) = book.worksheet_range(&name) else { continue };
        text.line(&format!("\n## Sheet: {name}\n"));
        for row in range.rows() {
            let mut cells: Vec<String> = row.iter().map(cell).collect();
            while cells.last().is_some_and(String::is_empty) {
                cells.pop();
            }
            if !cells.is_empty() {
                any = true;
                text.line(&cells.join(","));
            }
            if text.full {
                return Ok(text.out);
            }
        }
    }
    Ok(if any { text.out.trim().to_string() } else { String::new() })
}

/// A cell as CSV.
fn cell(value: &Data) -> String {
    let words = match value {
        Data::Empty => String::new(),
        // 0.1 + 0.2 is kept as 0.30000000000000004.
        Data::Float(n) => ((n * 1e9).round() / 1e9).to_string(),
        Data::DateTime(when) if when.is_datetime() => {
            let (year, month, day, hour, minute, second, _) = when.to_ymd_hms_milli();
            let time = format!("{hour:02}:{minute:02}");
            match (when.as_f64() < 1.0, hour, minute, second) {
                (true, ..) => time,
                (_, 0, 0, 0) => format!("{year}-{month:02}-{day:02}"),
                _ => format!("{year}-{month:02}-{day:02} {time}"),
            }
        }
        Data::DateTime(length) => {
            let minutes = (length.as_f64() * 24.0 * 60.0).round();
            format!("{}h {}m", (minutes / 60.0).trunc(), (minutes % 60.0).abs())
        }
        other => other.to_string(),
    };
    if words.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", words.replace('"', "\"\"").replace(['\r', '\n'], " "))
    } else {
        words
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn attachment(path: &Path) -> Attachment {
        Attachment {
            kind: AttachmentKind::File,
            path: path.display().to_string(),
            name: path.file_name().unwrap().to_string_lossy().into_owned(),
            mime_type: None,
            size_bytes: None,
            remote: None,
        }
    }

    /// Writes an Office file of these parts and returns what the agent would read.
    fn read(name: &str, parts: &[(&str, &str)]) -> Result<String, String> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(name);
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        for (part, xml) in parts {
            zip.start_file(*part, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(xml.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let made = for_reading(&dir.path().join("out"), attachment(&path))?;
        assert_eq!(made.name, name);
        assert!(made.path.ends_with(".md"));
        Ok(std::fs::read_to_string(made.path).unwrap())
    }

    fn document(body: &str) -> String {
        format!(r#"<w:document xmlns:w="w" xmlns:mc="mc"><w:body>{body}</w:body></w:document>"#)
    }
    fn p(words: &str) -> String {
        format!("<w:p><w:r><w:t>{words}</w:t></w:r></w:p>")
    }

    #[test]
    fn word_keeps_headings_lists_tables_and_signs() {
        let styles = r#"<w:styles xmlns:w="w"><w:style w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style></w:styles>"#;
        let cell = |words: &str| format!("<w:tc>{}</w:tc>", p(words));
        let body = [
            r#"<w:p><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr><w:r><w:t>Refunds</w:t></w:r></w:p>"#.to_string(),
            r#"<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">Ask </w:t></w:r><w:r><w:t>R&amp;D &#8212; now</w:t><w:tab/><w:t>today</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>"#.to_string(),
            r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Send it back</w:t></w:r></w:p>"#.to_string(),
            format!("<w:tbl><w:tr>{}{}</w:tr><w:tr>{}<w:tc>{}{}</w:tc></w:tr></w:tbl>", cell("Step"), cell("Owner"), cell("a|b"), p("Ops"), p("Sales")),
            format!("<mc:AlternateContent><mc:Choice>{}</mc:Choice><mc:Fallback>{}</mc:Fallback></mc:AlternateContent>", p("Once"), p("Once")),
        ]
        .concat();
        let text = read("plan.DOCX", &[("word/styles.xml", styles), ("word/document.xml", &document(&body))]).unwrap();
        assert_eq!(text, "# Refunds\n\nAsk R&D — now today\n  - Send it back\n| Step | Owner |\n| --- | --- |\n| a\\|b | Ops / Sales |\n\nOnce");
    }

    #[test]
    fn says_how_many_pictures_and_charts_were_left_out() {
        let parts = [
            ("word/document.xml", document(&p("Sales went up"))),
            ("word/media/image1.png", "png".into()),
            ("word/charts/chart1.xml", "<c/>".into()),
            ("word/charts/_rels/chart1.xml.rels", "<c/>".into()),
        ];
        let text = read("sales.docx", &parts.each_ref().map(|(name, xml)| (*name, xml.as_str()))).unwrap();
        assert_eq!(text, "[This is only the text of the file. Pictures and charts left out: 2.]\n\nSales went up");
    }

    #[test]
    fn slides_come_in_the_order_they_are_shown() {
        let slide = |title: &str, words: &str| {
            format!(r#"<p:sld xmlns:p="p" xmlns:a="a"><p:sp><p:nvPr><p:ph type="title"/></p:nvPr><a:p><a:r><a:t>{title}</a:t></a:r></a:p></p:sp><p:sp><a:p><a:r><a:t>{words}</a:t></a:r></a:p></p:sp></p:sld>"#)
        };
        let text = read(
            "talk.pptx",
            &[
                ("ppt/presentation.xml", r#"<p:presentation xmlns:p="p" xmlns:r="r"><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:presentation>"#),
                ("ppt/_rels/presentation.xml.rels", r#"<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="/ppt/slides/slide2.xml"/></Relationships>"#),
                ("ppt/slides/slide1.xml", &slide("Last", "bye")),
                ("ppt/slides/slide2.xml", &slide("First", "hello")),
            ],
        )
        .unwrap();
        assert_eq!(text, "## Slide 1\n\n### First\n\nhello\n\n## Slide 2\n\n### Last\n\nbye");
    }

    #[test]
    fn a_sheet_becomes_csv_with_real_dates() {
        let text = read(
            "steps.xlsx",
            &[
                ("xl/workbook.xml", r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Plan" sheetId="1" r:id="r1"/></sheets></workbook>"#),
                ("xl/_rels/workbook.xml.rels", r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#),
                ("xl/styles.xml", r#"<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/></cellXfs></styleSheet>"#),
                ("xl/worksheets/sheet1.xml", r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
                  <row r="1"><c r="A1" t="inlineStr"><is><t>Pack, then ship</t></is></c><c r="B1" s="1"><v>45292</v></c><c r="C1"><v>0.30000000000000004</v></c></row>
                  <row r="3"><c r="A3" t="inlineStr"><is><t>Call</t></is></c><c r="B3" s="2"><v>45292.5</v></c></row></sheetData></worksheet>"#),
            ],
        )
        .unwrap();
        assert_eq!(text, "## Sheet: Plan\n\n\"Pack, then ship\",2024-01-01,0.3\nCall,2024-01-01 12:00");
    }

    #[test]
    fn a_long_document_is_cut_and_says_so_and_long_lines_are_folded() {
        let body: String = (0..300).map(|_| p(&"word ".repeat(400))).collect();
        let text = read("long.docx", &[("word/document.xml", &document(&body))]).unwrap();
        assert!(text.len() < MAX_TEXT_BYTES + 200);
        assert!(text.ends_with("because it is too long.]"));
        assert!(text.lines().all(|l| l.chars().count() <= MAX_LINE_CHARS));
    }

    #[test]
    fn says_what_to_do_when_there_is_nothing_to_read() {
        assert!(read("empty.docx", &[("word/document.xml", &document(""))]).unwrap_err().contains("no text in it"));
        let dir = tempfile::tempdir().unwrap();
        for name in ["locked.docx", "locked.xlsx", "locked.pptx"] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"\xd0\xcf\x11\xe0 not a zip").unwrap();
            assert!(for_reading(dir.path(), attachment(&path)).unwrap_err().contains("password"));
        }
        assert!(for_reading(dir.path(), attachment(&dir.path().join("gone.docx"))).unwrap_err().contains("no longer there"));
    }

    #[test]
    fn other_files_stay_unless_their_name_cannot_be_in_a_read_rule() {
        let dir = tempfile::tempdir().unwrap();
        let plain = attachment(&dir.path().join("report.pdf"));
        assert_eq!(for_reading(dir.path(), plain.clone()).unwrap(), plain);

        let path = dir.path().join("my report (1).pdf");
        std::fs::write(&path, b"pdf").unwrap();
        let copy = for_reading(&dir.path().join("out"), attachment(&path)).unwrap();
        assert_eq!(copy.name, "my report (1).pdf");
        assert!(copy.path.ends_with("-my-report--1.pdf"), "{}", copy.path);
        assert_eq!(std::fs::read(copy.path).unwrap(), b"pdf");
    }
}
