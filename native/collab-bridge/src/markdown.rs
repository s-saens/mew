use std::collections::BTreeMap;

use pulldown_cmark::{CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

#[derive(Debug, Clone, PartialEq)]
pub enum AttrValue {
    Bool(bool),
    Int(i64),
    String(String),
    Null,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub name: String,
    pub attrs: BTreeMap<String, AttrValue>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TextRun {
    pub text: String,
    pub marks: Vec<Mark>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum MdNode {
    Element {
        name: String,
        attrs: BTreeMap<String, AttrValue>,
        children: Vec<MdNode>,
    },
    TextGroup(Vec<TextRun>),
}

pub fn is_supported_element_name(name: &str) -> bool {
    matches!(
        name,
        "paragraph"
            | "heading"
            | "codeBlock"
            | "blockquote"
            | "bulletList"
            | "orderedList"
            | "listItem"
            | "taskList"
            | "taskItem"
            | "horizontalRule"
            | "table"
            | "tableRow"
            | "tableHeader"
            | "tableCell"
            | "image"
            | "hardBreak"
    )
}

fn push_text(children: &mut Vec<MdNode>, text: String, marks: &[Mark]) {
    if text.is_empty() {
        return;
    }
    let run = TextRun {
        text,
        marks: marks.to_vec(),
    };
    if let Some(MdNode::TextGroup(runs)) = children.last_mut() {
        if let Some(last) = runs.last_mut() {
            if last.marks == run.marks {
                last.text.push_str(&run.text);
                return;
            }
        }
        runs.push(run);
    } else {
        children.push(MdNode::TextGroup(vec![run]));
    }
}

struct OpenFrame {
    name: String,
    attrs: BTreeMap<String, AttrValue>,
    children: Vec<MdNode>,
    is_task_list: bool,
    in_table_head: bool,
}

/// Parses standard GFM Markdown into the ProseMirror/Tiptap XML node tree used by Mew's
/// `default` Yrs fragment. Returns `None` when the document uses raw HTML or custom Mew
/// extensions (database blocks, toggles, media nodes, annotations) so Node can fall back
/// to the full Tiptap schema without data loss.
pub fn parse_markdown(input: &str) -> Option<Vec<MdNode>> {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);

    let parser = Parser::new_ext(input, options);
    let mut stack: Vec<OpenFrame> = Vec::new();
    let mut root: Vec<MdNode> = Vec::new();
    let mut active_marks: Vec<Mark> = Vec::new();
    let mut in_table_head = false;
    let mut in_image: Option<(String, String, String)> = None;

    for event in parser {
        if let Some((_, ref mut alt, _)) = in_image {
            match event {
                Event::Text(t) | Event::Code(t) => alt.push_str(&t),
                Event::SoftBreak | Event::HardBreak => alt.push(' '),
                Event::End(TagEnd::Image) => {
                    let (src, alt_text, title) = in_image.take().unwrap();
                    let mut attrs = BTreeMap::new();
                    attrs.insert("src".into(), AttrValue::String(src));
                    attrs.insert("alt".into(), AttrValue::String(alt_text));
                    if !title.is_empty() {
                        attrs.insert("title".into(), AttrValue::String(title));
                    }
                    let target = stack
                        .last_mut()
                        .map(|f| &mut f.children)
                        .unwrap_or(&mut root);
                    target.push(MdNode::Element {
                        name: "image".into(),
                        attrs,
                        children: Vec::new(),
                    });
                }
                _ => {}
            }
            continue;
        }

        match event {
            Event::Html(_) | Event::InlineHtml(_) => {
                // Custom Mew nodes (databases, toggles, audio/video/youtube, annotations)
                // serialize as HTML tags; fall back to Tiptap to preserve exact schema parity.
                return None;
            }
            Event::Start(tag) => match tag {
                Tag::Paragraph => stack.push(OpenFrame {
                    name: "paragraph".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                    is_task_list: false,
                    in_table_head: false,
                }),
                Tag::Heading { level, .. } => {
                    let lvl = match level {
                        HeadingLevel::H1 => 1,
                        HeadingLevel::H2 => 2,
                        HeadingLevel::H3 => 3,
                        HeadingLevel::H4 => 4,
                        HeadingLevel::H5 => 5,
                        HeadingLevel::H6 => 6,
                    };
                    let mut attrs = BTreeMap::new();
                    attrs.insert("level".into(), AttrValue::Int(lvl));
                    stack.push(OpenFrame {
                        name: "heading".into(),
                        attrs,
                        children: Vec::new(),
                        is_task_list: false,
                        in_table_head: false,
                    });
                }
                Tag::BlockQuote(_) => stack.push(OpenFrame {
                    name: "blockquote".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                    is_task_list: false,
                    in_table_head: false,
                }),
                Tag::CodeBlock(kind) => {
                    let mut attrs = BTreeMap::new();
                    if let CodeBlockKind::Fenced(lang) = kind {
                        let trimmed = lang.trim();
                        if !trimmed.is_empty() {
                            attrs.insert("language".into(), AttrValue::String(trimmed.to_string()));
                        } else {
                            attrs.insert("language".into(), AttrValue::Null);
                        }
                    } else {
                        attrs.insert("language".into(), AttrValue::Null);
                    }
                    stack.push(OpenFrame {
                        name: "codeBlock".into(),
                        attrs,
                        children: Vec::new(),
                        is_task_list: false,
                        in_table_head: false,
                    });
                }
                Tag::List(start) => {
                    let (name, mut attrs) = match start {
                        Some(n) => {
                            let mut a = BTreeMap::new();
                            a.insert("start".into(), AttrValue::Int(n as i64));
                            ("orderedList".to_string(), a)
                        }
                        None => ("bulletList".to_string(), BTreeMap::new()),
                    };
                    if name == "orderedList" && attrs.get("start") == Some(&AttrValue::Int(1)) {
                        attrs.insert("start".into(), AttrValue::Int(1));
                    }
                    stack.push(OpenFrame {
                        name,
                        attrs,
                        children: Vec::new(),
                        is_task_list: false,
                        in_table_head: false,
                    });
                }
                Tag::Item => stack.push(OpenFrame {
                    name: "listItem".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                    is_task_list: false,
                    in_table_head: false,
                }),
                Tag::Table(_) => stack.push(OpenFrame {
                    name: "table".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                    is_task_list: false,
                    in_table_head: false,
                }),
                Tag::TableHead => {
                    in_table_head = true;
                    stack.push(OpenFrame {
                        name: "tableRow".into(),
                        attrs: BTreeMap::new(),
                        children: Vec::new(),
                        is_task_list: false,
                        in_table_head: true,
                    });
                }
                Tag::TableRow => stack.push(OpenFrame {
                    name: "tableRow".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                    is_task_list: false,
                    in_table_head: false,
                }),
                Tag::TableCell => {
                    let cell_name = if in_table_head {
                        "tableHeader"
                    } else {
                        "tableCell"
                    };
                    stack.push(OpenFrame {
                        name: cell_name.into(),
                        attrs: BTreeMap::new(),
                        children: Vec::new(),
                        is_task_list: false,
                        in_table_head: false,
                    });
                    // Tiptap table cells wrap inline content in a paragraph node.
                    stack.push(OpenFrame {
                        name: "paragraph".into(),
                        attrs: BTreeMap::new(),
                        children: Vec::new(),
                        is_task_list: false,
                        in_table_head: false,
                    });
                }
                Tag::Strong => active_marks.push(Mark {
                    name: "bold".into(),
                    attrs: BTreeMap::new(),
                }),
                Tag::Emphasis => active_marks.push(Mark {
                    name: "italic".into(),
                    attrs: BTreeMap::new(),
                }),
                Tag::Strikethrough => active_marks.push(Mark {
                    name: "strike".into(),
                    attrs: BTreeMap::new(),
                }),
                Tag::Link { dest_url, .. } => {
                    let mut attrs = BTreeMap::new();
                    attrs.insert("href".into(), AttrValue::String(dest_url.to_string()));
                    attrs.insert("target".into(), AttrValue::Null);
                    attrs.insert("rel".into(), AttrValue::Null);
                    active_marks.push(Mark {
                        name: "link".into(),
                        attrs,
                    });
                }
                Tag::Image {
                    dest_url, title, ..
                } => {
                    in_image = Some((dest_url.to_string(), String::new(), title.to_string()));
                }
                _ => return None,
            },
            Event::End(tag_end) => match tag_end {
                TagEnd::Strong => pop_mark(&mut active_marks, "bold"),
                TagEnd::Emphasis => pop_mark(&mut active_marks, "italic"),
                TagEnd::Strikethrough => pop_mark(&mut active_marks, "strike"),
                TagEnd::Link => pop_mark(&mut active_marks, "link"),
                TagEnd::TableHead => {
                    in_table_head = false;
                    finish_frame(&mut stack, &mut root);
                }
                TagEnd::TableCell => {
                    // Close inner paragraph then tableHeader/tableCell.
                    finish_frame(&mut stack, &mut root);
                    finish_frame(&mut stack, &mut root);
                }
                TagEnd::Item => {
                    if let Some(mut frame) = stack.pop() {
                        // Tiptap list items wrap tight inline content in a paragraph.
                        wrap_loose_inlines(&mut frame.children);
                        let is_task = frame.name == "taskItem";
                        if is_task {
                            if let Some(parent) = stack.last_mut() {
                                if parent.name == "bulletList" {
                                    parent.name = "taskList".into();
                                    parent.is_task_list = true;
                                }
                            }
                        }
                        let node = MdNode::Element {
                            name: frame.name,
                            attrs: frame.attrs,
                            children: frame.children,
                        };
                        let target = stack
                            .last_mut()
                            .map(|f| &mut f.children)
                            .unwrap_or(&mut root);
                        target.push(node);
                    }
                }
                TagEnd::CodeBlock => {
                    if let Some(mut frame) = stack.pop() {
                        // Trim single trailing newline inside fenced code blocks to match Tiptap.
                        if let Some(MdNode::TextGroup(runs)) = frame.children.last_mut() {
                            if let Some(last) = runs.last_mut() {
                                if last.text.ends_with('\n') {
                                    last.text.pop();
                                }
                            }
                            runs.retain(|r| !r.text.is_empty());
                            if runs.is_empty() {
                                frame.children.pop();
                            }
                        }
                        let node = MdNode::Element {
                            name: frame.name,
                            attrs: frame.attrs,
                            children: frame.children,
                        };
                        let target = stack
                            .last_mut()
                            .map(|f| &mut f.children)
                            .unwrap_or(&mut root);
                        target.push(node);
                    }
                }
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::BlockQuote(_)
                | TagEnd::List(_)
                | TagEnd::Table
                | TagEnd::TableRow => {
                    finish_frame(&mut stack, &mut root);
                }
                _ => {}
            },
            Event::TaskListMarker(checked) => {
                if let Some(frame) = stack.last_mut() {
                    if frame.name == "listItem" {
                        frame.name = "taskItem".into();
                        frame
                            .attrs
                            .insert("checked".into(), AttrValue::Bool(checked));
                    }
                }
            }
            Event::Text(text) => {
                let target = stack
                    .last_mut()
                    .map(|f| &mut f.children)
                    .unwrap_or(&mut root);
                push_text(target, text.to_string(), &active_marks);
            }
            Event::Code(code) => {
                let mut marks = active_marks.clone();
                marks.push(Mark {
                    name: "code".into(),
                    attrs: BTreeMap::new(),
                });
                let target = stack
                    .last_mut()
                    .map(|f| &mut f.children)
                    .unwrap_or(&mut root);
                push_text(target, code.to_string(), &marks);
            }
            Event::SoftBreak => {
                let target = stack
                    .last_mut()
                    .map(|f| &mut f.children)
                    .unwrap_or(&mut root);
                push_text(target, "\n".into(), &active_marks);
            }
            Event::HardBreak => {
                let target = stack
                    .last_mut()
                    .map(|f| &mut f.children)
                    .unwrap_or(&mut root);
                target.push(MdNode::Element {
                    name: "hardBreak".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                });
            }
            Event::Rule => {
                let target = stack
                    .last_mut()
                    .map(|f| &mut f.children)
                    .unwrap_or(&mut root);
                target.push(MdNode::Element {
                    name: "horizontalRule".into(),
                    attrs: BTreeMap::new(),
                    children: Vec::new(),
                });
            }
            _ => return None,
        }
    }

    if root.is_empty() {
        root.push(MdNode::Element {
            name: "paragraph".into(),
            attrs: BTreeMap::new(),
            children: Vec::new(),
        });
    }

    Some(root)
}

fn pop_mark(marks: &mut Vec<Mark>, name: &str) {
    if let Some(pos) = marks.iter().rposition(|m| m.name == name) {
        marks.remove(pos);
    }
}

fn finish_frame(stack: &mut Vec<OpenFrame>, root: &mut Vec<MdNode>) {
    if let Some(frame) = stack.pop() {
        let _ = (frame.is_task_list, frame.in_table_head);
        let node = MdNode::Element {
            name: frame.name,
            attrs: frame.attrs,
            children: frame.children,
        };
        let target = stack
            .last_mut()
            .map(|f| &mut f.children)
            .unwrap_or(root);
        target.push(node);
    }
}

fn is_inline_node(node: &MdNode) -> bool {
    match node {
        MdNode::TextGroup(_) => true,
        MdNode::Element { name, .. } => matches!(name.as_str(), "image" | "hardBreak"),
    }
}

fn wrap_loose_inlines(children: &mut Vec<MdNode>) {
    if !children.iter().any(is_inline_node) {
        return;
    }
    let old = std::mem::take(children);
    let mut inline_buf: Vec<MdNode> = Vec::new();
    for child in old {
        if is_inline_node(&child) {
            inline_buf.push(child);
        } else {
            if !inline_buf.is_empty() {
                children.push(MdNode::Element {
                    name: "paragraph".into(),
                    attrs: BTreeMap::new(),
                    children: std::mem::take(&mut inline_buf),
                });
            }
            children.push(child);
        }
    }
    if !inline_buf.is_empty() {
        children.push(MdNode::Element {
            name: "paragraph".into(),
            attrs: BTreeMap::new(),
            children: inline_buf,
        });
    }
}

/// Serializes the ProseMirror/Tiptap XML node tree back to Markdown compatible with
/// `tiptap-markdown`'s `getMarkdown()`.
pub fn serialize_markdown(nodes: &[MdNode]) -> String {
    let mut blocks = Vec::new();
    for node in nodes {
        blocks.push(serialize_block(node, 0));
    }
    blocks.join("\n\n")
}

fn serialize_block(node: &MdNode, indent: usize) -> String {
    let pad = " ".repeat(indent);
    match node {
        MdNode::TextGroup(runs) => format!("{pad}{}", serialize_runs(runs)),
        MdNode::Element {
            name,
            attrs,
            children,
        } => match name.as_str() {
            "paragraph" => format!("{pad}{}", serialize_inlines(children)),
            "heading" => {
                let level = match attrs.get("level") {
                    Some(AttrValue::Int(n)) if (1..=6).contains(n) => *n as usize,
                    _ => 1,
                };
                format!("{pad}{} {}", "#".repeat(level), serialize_inlines(children))
            }
            "codeBlock" => {
                let lang = match attrs.get("language") {
                    Some(AttrValue::String(s)) => s.as_str(),
                    _ => "",
                };
                let body = plain_text(children);
                format!("{pad}```{lang}\n{body}\n{pad}```")
            }
            "blockquote" => {
                let inner = serialize_markdown(children);
                inner
                    .lines()
                    .map(|line| {
                        if line.is_empty() {
                            format!("{pad}>")
                        } else {
                            format!("{pad}> {line}")
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            }
            "bulletList" => children
                .iter()
                .map(|item| serialize_list_item(item, "- ", indent))
                .collect::<Vec<_>>()
                .join("\n"),
            "orderedList" => {
                let start = match attrs.get("start") {
                    Some(AttrValue::Int(n)) if *n >= 0 => *n,
                    _ => 1,
                };
                children
                    .iter()
                    .enumerate()
                    .map(|(i, item)| {
                        serialize_list_item(item, &format!("{}. ", start + i as i64), indent)
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            }
            "taskList" => children
                .iter()
                .map(|item| {
                    let checked = match item {
                        MdNode::Element { attrs, .. } => {
                            matches!(attrs.get("checked"), Some(AttrValue::Bool(true)))
                        }
                        _ => false,
                    };
                    let marker = if checked { "- [x] " } else { "- [ ] " };
                    serialize_list_item(item, marker, indent)
                })
                .collect::<Vec<_>>()
                .join("\n"),
            "horizontalRule" => format!("{pad}---"),
            "table" => serialize_table(children),
            _ => serialize_inlines(children),
        },
    }
}

fn serialize_list_item(item: &MdNode, marker: &str, indent: usize) -> String {
    let pad = " ".repeat(indent);
    let children = match item {
        MdNode::Element { children, .. } => children.as_slice(),
        _ => return String::new(),
    };
    let mut lines = Vec::new();
    for (idx, child) in children.iter().enumerate() {
        if idx == 0 {
            let rendered = serialize_block(child, 0);
            lines.push(format!("{pad}{marker}{rendered}"));
        } else {
            lines.push(serialize_block(child, indent + marker.len()));
        }
    }
    if lines.is_empty() {
        format!("{pad}{}", marker.trim_end())
    } else {
        lines.join("\n")
    }
}

fn serialize_table(rows: &[MdNode]) -> String {
    let mut out = Vec::new();
    for (row_idx, row) in rows.iter().enumerate() {
        let cells = match row {
            MdNode::Element { children, .. } => children.as_slice(),
            _ => continue,
        };
        let rendered: Vec<String> = cells
            .iter()
            .map(|cell| match cell {
                // A bare pipe ends the cell on the next read, even inside code.
                MdNode::Element { children, .. } => serialize_markdown(children)
                    .replace('\n', " ")
                    .replace('|', "\\|"),
                _ => String::new(),
            })
            .collect();
        out.push(format!("| {} |", rendered.join(" | ")));
        if row_idx == 0 {
            let sep = vec!["---"; rendered.len().max(1)].join(" | ");
            out.push(format!("| {sep} |"));
        }
    }
    out.join("\n")
}

fn serialize_inlines(nodes: &[MdNode]) -> String {
    let mut out = String::new();
    for node in nodes {
        match node {
            MdNode::TextGroup(runs) => out.push_str(&serialize_runs(runs)),
            MdNode::Element { name, attrs, .. } => match name.as_str() {
                "hardBreak" => out.push_str("\\\n"),
                "image" => {
                    let alt = match attrs.get("alt") {
                        Some(AttrValue::String(s)) => s.as_str(),
                        _ => "",
                    };
                    let src = match attrs.get("src") {
                        Some(AttrValue::String(s)) => s.as_str(),
                        _ => "",
                    };
                    match attrs.get("title") {
                        Some(AttrValue::String(title)) if !title.is_empty() => {
                            out.push_str(&format!("![{alt}]({src} \"{title}\")"));
                        }
                        _ => out.push_str(&format!("![{alt}]({src})")),
                    }
                }
                _ => {}
            },
        }
    }
    out
}

fn serialize_runs(runs: &[TextRun]) -> String {
    let mut out = String::new();
    for run in runs {
        let mut s = run.text.clone();
        for mark in &run.marks {
            match mark.name.as_str() {
                "code" => s = format!("`{s}`"),
                "bold" => s = format!("**{s}**"),
                "italic" => s = format!("*{s}*"),
                "strike" => s = format!("~~{s}~~"),
                "link" => {
                    let href = match mark.attrs.get("href") {
                        Some(AttrValue::String(h)) => h.as_str(),
                        _ => "",
                    };
                    s = format!("[{s}]({href})");
                }
                _ => {}
            }
        }
        out.push_str(&s);
    }
    out
}

fn plain_text(nodes: &[MdNode]) -> String {
    let mut out = String::new();
    for node in nodes {
        match node {
            MdNode::TextGroup(runs) => {
                for r in runs {
                    out.push_str(&r.text);
                }
            }
            MdNode::Element { children, .. } => out.push_str(&plain_text(children)),
        }
    }
    out
}
