use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use yrs::types::xml::{XmlElementPrelim, XmlOut, XmlTextPrelim};
use yrs::types::Attrs;
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{
    Any, Doc, OffsetKind, Options, Out, ReadTxn, StateVector, Subscription, Text, Transact, Update,
    Xml, XmlElementRef, XmlFragment, XmlFragmentRef, XmlTextRef,
};

use crate::markdown::{
    is_supported_element_name, parse_markdown, serialize_markdown, AttrValue, Mark, MdNode, TextRun,
};

pub struct ReconcileOutcome {
    pub changed: bool,
    pub supported: bool,
    pub update: Option<Vec<u8>>,
}

pub struct PrepareEditOutcome {
    pub ok: bool,
    pub conflict: bool,
    pub supported: bool,
    pub update: Option<Vec<u8>>,
}

pub struct BridgeCore {
    doc: Doc,
    pending: Arc<Mutex<Vec<u8>>>,
    _sub: Subscription,
}

impl BridgeCore {
    pub fn new() -> Result<Self, String> {
        let mut options = Options::default();
        options.offset_kind = OffsetKind::Utf16;
        let doc = Doc::with_options(options);
        let pending = Arc::new(Mutex::new(Vec::new()));
        let sink = pending.clone();
        let sub = doc
            .observe_update_v1(move |_txn, event| {
                if let Ok(mut buf) = sink.lock() {
                    buf.extend_from_slice(&event.update);
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            doc,
            pending,
            _sub: sub,
        })
    }

    pub fn client_id(&self) -> u64 {
        self.doc.client_id().get()
    }

    pub fn state_vector(&self) -> Vec<u8> {
        let txn = self.doc.transact();
        txn.state_vector().encode_v1()
    }

    pub fn encode_state_as_update(&self, state_vector: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let sv = match state_vector {
            Some(bytes) => StateVector::decode_v1(bytes).map_err(|e| e.to_string())?,
            None => StateVector::default(),
        };
        let txn = self.doc.transact();
        Ok(txn.encode_state_as_update_v1(&sv))
    }

    pub fn apply_update(&self, update: &[u8]) -> Result<Option<Vec<u8>>, String> {
        let parsed = Update::decode_v1(update).map_err(|e| e.to_string())?;
        {
            let mut txn = self.doc.transact_mut();
            txn.apply_update(parsed).map_err(|e| e.to_string())?;
        }
        let mut buf = self.pending.lock().map_err(|e| e.to_string())?;
        if buf.is_empty() {
            Ok(None)
        } else {
            Ok(Some(std::mem::take(&mut *buf)))
        }
    }

    pub fn get_markdown(&self) -> Option<String> {
        let txn = self.doc.transact();
        let Some(frag) = txn.get_xml_fragment("default") else {
            return Some(String::new());
        };
        let nodes = read_children_from_fragment(&frag, &txn)?;
        Some(serialize_markdown(&nodes))
    }

    fn read_default_nodes(&self) -> Option<Vec<MdNode>> {
        let txn = self.doc.transact();
        let frag = txn.get_xml_fragment("default")?;
        read_children_from_fragment(&frag, &txn)
    }

    /// Reconciles an externally modified Markdown body onto the `default` Yrs XML fragment.
    /// Uses an append-only fast path whenever complete trailing blocks are added so existing
    /// Yrs node identities (and user editor carets) remain untouched.
    pub fn reconcile_markdown(
        &self,
        body: &str,
        previous_disk_body: Option<&str>,
    ) -> Result<ReconcileOutcome, String> {
        let current_nodes = match self.read_default_nodes() {
            Some(nodes) => nodes,
            None => {
                // Fragment may not exist yet (empty room) or contains unsupported custom node.
                let txn = self.doc.transact();
                if txn.get_xml_fragment("default").is_some() {
                    return Ok(ReconcileOutcome {
                        changed: false,
                        supported: false,
                        update: None,
                    });
                }
                Vec::new()
            }
        };

        let current_md = if current_nodes.is_empty() {
            String::new()
        } else {
            serialize_markdown(&current_nodes)
        };
        if body == current_md || body == format!("{current_md}\n") {
            return Ok(ReconcileOutcome {
                changed: false,
                supported: true,
                update: None,
            });
        }

        let Some(next_nodes) = parse_markdown(body) else {
            return Ok(ReconcileOutcome {
                changed: false,
                supported: false,
                update: None,
            });
        };

        // Drain any stale pending bytes before running our local edit transaction.
        self.pending.lock().map_err(|e| e.to_string())?.clear();

        let appended = self.try_append_blocks(
            &current_nodes,
            &current_md,
            previous_disk_body,
            body,
            &next_nodes,
        );

        if !appended {
            let frag = self.doc.get_or_insert_xml_fragment("default");
            let mut txn = self.doc.transact_mut();
            reconcile_fragment(&frag, &current_nodes, &next_nodes, &mut txn);
        }

        let mut buf = self.pending.lock().map_err(|e| e.to_string())?;
        if buf.is_empty() {
            Ok(ReconcileOutcome {
                changed: false,
                supported: true,
                update: None,
            })
        } else {
            Ok(ReconcileOutcome {
                changed: true,
                supported: true,
                update: Some(std::mem::take(&mut *buf)),
            })
        }
    }

    /// Mirrors `appendDiskBlocks` in `server/collabAgent.ts`.
    fn try_append_blocks(
        &self,
        current_nodes: &[MdNode],
        current_md: &str,
        previous_disk_body: Option<&str>,
        after: &str,
        next_nodes: &[MdNode],
    ) -> bool {
        if current_md.is_empty() {
            return false;
        }
        let before = if after.starts_with(current_md) {
            Some(current_md)
        } else {
            previous_disk_body
        };
        let Some(before) = before else {
            return false;
        };
        if before.is_empty() || !after.starts_with(before) {
            return false;
        }
        let Some(prev_nodes) = parse_markdown(before) else {
            return false;
        };
        if next_nodes.len() <= prev_nodes.len() || next_nodes[..prev_nodes.len()] != prev_nodes[..]
        {
            return false;
        }
        let includes_live_prefix = current_nodes.len() >= prev_nodes.len()
            && current_nodes.len() <= next_nodes.len()
            && next_nodes[..current_nodes.len()] == current_nodes[..];
        let start = if includes_live_prefix {
            current_nodes.len()
        } else {
            prev_nodes.len()
        };
        if start < next_nodes.len() {
            let frag = self.doc.get_or_insert_xml_fragment("default");
            let mut txn = self.doc.transact_mut();
            for node in &next_nodes[start..] {
                let len = frag.len(&txn);
                insert_md_node_into_fragment(&frag, len, node, &mut txn);
            }
        }
        true
    }

    /// Mirrors `markdownRoomEdit` in `server/collabAgent.ts`: validates that the room matches
    /// `before_body`, prepares the candidate Yrs update on an isolated clone, and returns the
    /// diff without mutating `self`.
    pub fn prepare_edit(
        &self,
        before_body: &str,
        next_body: &str,
    ) -> Result<PrepareEditOutcome, String> {
        let Some(current_md) = self.get_markdown() else {
            return Ok(PrepareEditOutcome {
                ok: false,
                conflict: false,
                supported: false,
                update: None,
            });
        };
        if before_body != current_md && before_body != format!("{current_md}\n") {
            return Ok(PrepareEditOutcome {
                ok: false,
                conflict: true,
                supported: true,
                update: None,
            });
        }
        if before_body == next_body {
            return Ok(PrepareEditOutcome {
                ok: true,
                conflict: false,
                supported: true,
                update: None,
            });
        }
        let draft = BridgeCore::new()?;
        let snapshot = self.encode_state_as_update(None)?;
        draft.apply_update(&snapshot)?;
        let baseline = draft.state_vector();
        let outcome = draft.reconcile_markdown(next_body, Some(before_body))?;
        if !outcome.supported {
            return Ok(PrepareEditOutcome {
                ok: false,
                conflict: false,
                supported: false,
                update: None,
            });
        }
        let diff = draft.encode_state_as_update(Some(&baseline))?;
        Ok(PrepareEditOutcome {
            ok: true,
            conflict: false,
            supported: true,
            update: if diff.is_empty() { None } else { Some(diff) },
        })
    }
}

fn any_to_attr(any: &Any) -> AttrValue {
    match any {
        Any::Bool(b) => AttrValue::Bool(*b),
        Any::BigInt(n) => AttrValue::Int(*n),
        Any::Number(f) => AttrValue::Int(*f as i64),
        Any::String(s) => AttrValue::String(s.to_string()),
        _ => AttrValue::Null,
    }
}

fn attr_to_any(val: &AttrValue) -> Any {
    match val {
        AttrValue::Bool(b) => Any::Bool(*b),
        AttrValue::Int(n) => Any::BigInt(*n),
        AttrValue::String(s) => Any::String(s.clone().into()),
        AttrValue::Null => Any::Null,
    }
}

fn read_xml_text<T: ReadTxn>(text: &XmlTextRef, txn: &T) -> Vec<TextRun> {
    let mut runs = Vec::new();
    for delta in text.diff(txn, yrs::types::text::YChange::identity) {
        if let Out::Any(Any::String(s)) = delta.insert {
            if s.is_empty() {
                continue;
            }
            let mut marks = Vec::new();
            if let Some(attrs) = delta.attributes {
                let mut keys: Vec<(&str, &Any)> = attrs
                    .iter()
                    .map(|(k, v)| (k.as_ref(), v))
                    .collect();
                keys.sort_by_key(|(k, _)| *k);
                for (k, v) in keys {
                    if matches!(v, Any::Null) {
                        continue;
                    }
                    let base = k.split("--").next().unwrap_or(k);
                    let mut mark_attrs = BTreeMap::new();
                    if let Any::Map(map) = v {
                        for (ak, av) in map.iter() {
                            mark_attrs.insert(ak.clone(), any_to_attr(av));
                        }
                    }
                    marks.push(Mark {
                        name: base.to_string(),
                        attrs: mark_attrs,
                    });
                }
            }
            runs.push(TextRun {
                text: s.to_string(),
                marks,
            });
        }
    }
    runs
}

fn read_children_from_fragment<T: ReadTxn>(frag: &XmlFragmentRef, txn: &T) -> Option<Vec<MdNode>> {
    let mut out = Vec::new();
    for child in frag.children(txn) {
        out.push(read_xml_out(child, txn)?);
    }
    Some(out)
}

fn read_children_from_element<T: ReadTxn>(elem: &XmlElementRef, txn: &T) -> Option<Vec<MdNode>> {
    let mut out = Vec::new();
    for child in elem.children(txn) {
        out.push(read_xml_out(child, txn)?);
    }
    Some(out)
}

fn read_xml_out<T: ReadTxn>(child: XmlOut, txn: &T) -> Option<MdNode> {
    match child {
        XmlOut::Text(text) => Some(MdNode::TextGroup(read_xml_text(&text, txn))),
        XmlOut::Element(elem) => {
            let name = elem.tag().to_string();
            if !is_supported_element_name(&name) {
                return None;
            }
            let mut attrs = BTreeMap::new();
            for (k, v) in elem.attributes(txn) {
                let val = match &v {
                    Out::Any(any) => any_to_attr(any),
                    _ => AttrValue::Null,
                };
                attrs.insert(k.to_string(), val);
            }
            let children = read_children_from_element(&elem, txn)?;
            Some(MdNode::Element {
                name,
                attrs,
                children,
            })
        }
        XmlOut::Fragment(_) => None,
    }
}

fn marks_to_attrs(marks: &[Mark]) -> Attrs {
    let mut map = HashMap::new();
    for mark in marks {
        let mut inner = HashMap::new();
        for (k, v) in &mark.attrs {
            inner.insert(k.clone(), attr_to_any(v));
        }
        map.insert(Arc::from(mark.name.as_str()), Any::Map(Arc::new(inner)));
    }
    Attrs::from(map)
}

fn populate_xml_text(xml_text: &XmlTextRef, runs: &[TextRun], txn: &mut yrs::TransactionMut) {
    let mut pos: u32 = 0;
    let mut active_keys: Vec<String> = Vec::new();
    for run in runs {
        let len = run.text.encode_utf16().count() as u32;
        let mut map = HashMap::new();
        for mark in &run.marks {
            let mut inner = HashMap::new();
            for (k, v) in &mark.attrs {
                inner.insert(k.clone(), attr_to_any(v));
            }
            map.insert(Arc::from(mark.name.as_str()), Any::Map(Arc::new(inner)));
        }
        // Explicitly close marks that were active on the preceding run so Yrs does not inherit them.
        for prev_key in &active_keys {
            if !map.contains_key(prev_key.as_str()) {
                map.insert(Arc::from(prev_key.as_str()), Any::Null);
            }
        }
        if map.is_empty() {
            xml_text.insert(txn, pos, &run.text);
        } else {
            xml_text.insert_with_attributes(txn, pos, &run.text, Attrs::from(map));
        }
        active_keys = run.marks.iter().map(|m| m.name.clone()).collect();
        pos += len;
    }
}

fn insert_md_node_into_fragment(
    frag: &XmlFragmentRef,
    index: u32,
    node: &MdNode,
    txn: &mut yrs::TransactionMut,
) {
    match node {
        MdNode::TextGroup(runs) => {
            let xml_text = frag.insert(txn, index, XmlTextPrelim::new(""));
            populate_xml_text(&xml_text, runs, txn);
        }
        MdNode::Element {
            name,
            attrs,
            children,
        } => {
            let elem = frag.insert(txn, index, XmlElementPrelim::empty(name.as_str()));
            for (k, v) in attrs {
                if !matches!(v, AttrValue::Null) {
                    elem.insert_attribute(txn, k.as_str(), attr_to_any(v));
                }
            }
            for (i, child) in children.iter().enumerate() {
                insert_md_node_into_element(&elem, i as u32, child, txn);
            }
        }
    }
}

fn insert_md_node_into_element(
    parent: &XmlElementRef,
    index: u32,
    node: &MdNode,
    txn: &mut yrs::TransactionMut,
) {
    match node {
        MdNode::TextGroup(runs) => {
            let xml_text = parent.insert(txn, index, XmlTextPrelim::new(""));
            populate_xml_text(&xml_text, runs, txn);
        }
        MdNode::Element {
            name,
            attrs,
            children,
        } => {
            let elem = parent.insert(txn, index, XmlElementPrelim::empty(name.as_str()));
            for (k, v) in attrs {
                if !matches!(v, AttrValue::Null) {
                    elem.insert_attribute(txn, k.as_str(), attr_to_any(v));
                }
            }
            for (i, child) in children.iter().enumerate() {
                insert_md_node_into_element(&elem, i as u32, child, txn);
            }
        }
    }
}

fn reconcile_fragment(
    frag: &XmlFragmentRef,
    current: &[MdNode],
    next: &[MdNode],
    txn: &mut yrs::TransactionMut,
) {
    let mut left = 0usize;
    let mut right = current.len();
    let mut limit = next.len();
    while left < right && left < limit && current[left] == next[left] {
        left += 1;
    }
    while right > left && limit > left && current[right - 1] == next[limit - 1] {
        right -= 1;
        limit -= 1;
    }
    let overlap = right.min(limit);
    if right > overlap {
        frag.remove_range(txn, overlap as u32, (right - overlap) as u32);
    }
    for i in left..limit {
        let desired = &next[i];
        if i < overlap {
            if same_kind(&current[i], desired) {
                if let Some(child) = frag.get(txn, i as u32) {
                    patch_child(child, &current[i], desired, txn);
                    continue;
                }
            }
            frag.remove_range(txn, i as u32, 1);
        }
        insert_md_node_into_fragment(frag, i as u32, desired, txn);
    }
}

fn reconcile_element(
    parent: &XmlElementRef,
    current: &[MdNode],
    next: &[MdNode],
    txn: &mut yrs::TransactionMut,
) {
    let mut left = 0usize;
    let mut right = current.len();
    let mut limit = next.len();
    while left < right && left < limit && current[left] == next[left] {
        left += 1;
    }
    while right > left && limit > left && current[right - 1] == next[limit - 1] {
        right -= 1;
        limit -= 1;
    }
    let overlap = right.min(limit);
    if right > overlap {
        parent.remove_range(txn, overlap as u32, (right - overlap) as u32);
    }
    for i in left..limit {
        let desired = &next[i];
        if i < overlap {
            if same_kind(&current[i], desired) {
                if let Some(child) = parent.get(txn, i as u32) {
                    patch_child(child, &current[i], desired, txn);
                    continue;
                }
            }
            parent.remove_range(txn, i as u32, 1);
        }
        insert_md_node_into_element(parent, i as u32, desired, txn);
    }
}

fn same_kind(a: &MdNode, b: &MdNode) -> bool {
    match (a, b) {
        (MdNode::TextGroup(_), MdNode::TextGroup(_)) => true,
        (MdNode::Element { name: na, .. }, MdNode::Element { name: nb, .. }) => na == nb,
        _ => false,
    }
}

fn patch_child(child: XmlOut, current: &MdNode, desired: &MdNode, txn: &mut yrs::TransactionMut) {
    match (child, current, desired) {
        (XmlOut::Text(xml_text), MdNode::TextGroup(prev_runs), MdNode::TextGroup(next_runs)) => {
            patch_xml_text(&xml_text, prev_runs, next_runs, txn);
        }
        (
            XmlOut::Element(elem),
            MdNode::Element {
                attrs: prev_attrs,
                children: prev_children,
                ..
            },
            MdNode::Element {
                attrs: next_attrs,
                children: next_children,
                ..
            },
        ) => {
            for (k, v) in next_attrs {
                if prev_attrs.get(k) == Some(v) {
                    continue;
                }
                if matches!(v, AttrValue::Null) {
                    elem.remove_attribute(txn, k);
                } else {
                    elem.insert_attribute(txn, k.as_str(), attr_to_any(v));
                }
            }
            for k in prev_attrs.keys() {
                if !next_attrs.contains_key(k) {
                    elem.remove_attribute(txn, k);
                }
            }
            reconcile_element(&elem, prev_children, next_children, txn);
        }
        _ => {}
    }
}

fn patch_xml_text(
    xml_text: &XmlTextRef,
    prev_runs: &[TextRun],
    next_runs: &[TextRun],
    txn: &mut yrs::TransactionMut,
) {
    let before: Vec<u16> = prev_runs
        .iter()
        .flat_map(|r| r.text.encode_utf16())
        .collect();
    let after: Vec<u16> = next_runs
        .iter()
        .flat_map(|r| r.text.encode_utf16())
        .collect();

    let mut start = 0usize;
    let mut end = before.len();
    let mut limit = after.len();
    while start < end && start < limit && before[start] == after[start] {
        start += 1;
    }
    if start > 0 && start < before.len() && (0xDC00..=0xDFFF).contains(&before[start]) {
        start -= 1;
    }
    while end > start && limit > start && before[end - 1] == after[limit - 1] {
        end -= 1;
        limit -= 1;
    }
    if end < before.len() && (0xDC00..=0xDFFF).contains(&before[end]) {
        end += 1;
        limit += 1;
    }

    if end > start {
        xml_text.remove_range(txn, start as u32, (end - start) as u32);
    }

    let mut pos = 0usize;
    for run in next_runs {
        let units: Vec<u16> = run.text.encode_utf16().collect();
        let run_end = pos + units.len();
        let from = pos.max(start);
        let to = run_end.min(limit);
        if to > from {
            let slice = String::from_utf16_lossy(&units[from - pos..to - pos]);
            if run.marks.is_empty() {
                xml_text.insert(txn, from as u32, &slice);
            } else {
                xml_text.insert_with_attributes(
                    txn,
                    from as u32,
                    &slice,
                    marks_to_attrs(&run.marks),
                );
            }
        }
        pos = run_end;
    }

    // Reconcile marks if either side carries formatting.
    let has_marks = prev_runs.iter().any(|r| !r.marks.is_empty())
        || next_runs.iter().any(|r| !r.marks.is_empty());
    if !has_marks {
        return;
    }
    let deltas = xml_text.diff(txn, yrs::types::text::YChange::identity);
    let mut current_runs: Vec<(usize, HashMap<String, Any>)> = Vec::new();
    for delta in deltas {
        if let Out::Any(Any::String(s)) = delta.insert {
            let len = s.encode_utf16().count();
            let mut m = HashMap::new();
            if let Some(a) = delta.attributes {
                for (k, v) in a.iter() {
                    m.insert(k.to_string(), v.clone());
                }
            }
            current_runs.push((len, m));
        }
    }
    let mut run_idx = 0usize;
    let mut offset = 0usize;
    let mut cursor = 0usize;
    for run in next_runs {
        let desired = marks_to_attrs(&run.marks);
        let mut remaining = run.text.encode_utf16().count();
        while remaining > 0 && run_idx < current_runs.len() {
            let (cur_len, ref actual) = current_runs[run_idx];
            let chunk = remaining.min(cur_len - offset);
            let mut diff_map: HashMap<Arc<str>, Any> = HashMap::new();
            for (k, v) in desired.iter() {
                if actual.get(k.as_ref()) != Some(v) {
                    diff_map.insert(k.clone(), v.clone());
                }
            }
            for k in actual.keys() {
                if !desired.contains_key(k.as_str()) {
                    diff_map.insert(Arc::from(k.as_str()), Any::Null);
                }
            }
            if !diff_map.is_empty() {
                xml_text.format(txn, cursor as u32, chunk as u32, Attrs::from(diff_map));
            }
            cursor += chunk;
            remaining -= chunk;
            offset += chunk;
            if offset == cur_len {
                run_idx += 1;
                offset = 0;
            }
        }
    }
}

/// Encodes a single-client `y-protocols/awareness` update payload matching `encodeAwarenessUpdate`.
pub fn encode_awareness_payload(client_id: u64, clock: u32, state_json: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(state_json.len() + 24);
    write_var_uint(&mut out, 1); // count = 1 client
    write_var_uint(&mut out, client_id);
    write_var_uint(&mut out, clock as u64);
    write_var_uint(&mut out, state_json.len() as u64);
    out.extend_from_slice(state_json.as_bytes());
    out
}

fn write_var_uint(out: &mut Vec<u8>, mut num: u64) {
    while num > 0x7f {
        out.push(((num & 0x7f) as u8) | 0x80);
        num >>= 7;
    }
    out.push((num & 0x7f) as u8);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_common_gfm_markdown_and_korean() {
        let doc = BridgeCore::new().unwrap();
        let md = "# 제목\n\n**굵게** 그리고 *기울임* 및 `코드`와 [링크](https://example.com)\n\n- 항목 1\n- 항목 2\n\n```ts\nconst x = 1\n```";
        let res = doc.reconcile_markdown(md, None).unwrap();
        assert!(res.supported);
        assert!(res.changed);
        assert!(res.update.is_some());
        let rendered = doc.get_markdown().unwrap();
        assert!(rendered.contains("# 제목"));
        assert!(rendered.contains("**굵게**"));
        assert!(rendered.contains("`코드`"));
        assert!(rendered.contains("[링크](https://example.com)"));
        assert!(rendered.contains("```ts\nconst x = 1\n```"));
    }

    #[test]
    fn table_pipes_survive_repeated_saves() {
        let doc = BridgeCore::new().unwrap();
        let md = "| 1. curl | B |\n| --- | --- |\n| `sh \\| bash` | a \\| b |";
        doc.reconcile_markdown(md, None).unwrap();
        assert_eq!(doc.get_markdown().unwrap(), md);
        assert!(!doc.reconcile_markdown(md, None).unwrap().changed);
    }

    #[test]
    fn append_fast_path_preserves_existing_nodes() {
        let doc = BridgeCore::new().unwrap();
        doc.reconcile_markdown("First paragraph", None).unwrap();
        let res = doc
            .reconcile_markdown("First paragraph\n\nSecond paragraph", Some("First paragraph"))
            .unwrap();
        assert!(res.supported);
        assert!(res.changed);
        assert_eq!(
            doc.get_markdown().unwrap(),
            "First paragraph\n\nSecond paragraph"
        );
    }

    #[test]
    fn prepare_edit_checks_conflicts_without_mutating_live_doc() {
        let doc = BridgeCore::new().unwrap();
        doc.reconcile_markdown("Hello world", None).unwrap();

        let conflict = doc.prepare_edit("Stale text", "New text").unwrap();
        assert!(conflict.conflict);
        assert!(!conflict.ok);

        let prepared = doc.prepare_edit("Hello world", "Checked edit").unwrap();
        assert!(prepared.ok);
        assert!(prepared.update.is_some());
        // Live doc unchanged until update applied.
        assert_eq!(doc.get_markdown().unwrap(), "Hello world");

        doc.apply_update(prepared.update.as_ref().unwrap()).unwrap();
        assert_eq!(doc.get_markdown().unwrap(), "Checked edit");
    }

    #[test]
    fn custom_html_falls_back_cleanly() {
        let doc = BridgeCore::new().unwrap();
        let res = doc
            .reconcile_markdown("<div data-mew-db=\"abc\"></div>", None)
            .unwrap();
        assert!(!res.supported);
        assert!(!res.changed);
    }

    #[test]
    fn awareness_encoding_matches_y_protocols_wire_format() {
        let payload = encode_awareness_payload(42, 1, r#"{"user":{"name":"agent"}}"#);
        assert_eq!(payload[0], 1); // count
        assert_eq!(payload[1], 42); // client_id
        assert_eq!(payload[2], 1); // clock
        assert_eq!(payload[3] as usize, r#"{"user":{"name":"agent"}}"#.len());
    }
}
