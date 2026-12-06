//! Rust port of `parsePartialToolInput` (common/src/util/partial-tool-input.ts).
//!
//! Scans the JavaScript state machine over UTF-16 code units (so indices and
//! slicing match JavaScript), closes the prefix into valid JSON, and parses it
//! with serde_json (key order preserved). See README.md for how to build it.

use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde_json::Value;

// --- UTF-16 code-unit access -------------------------------------------------

trait CodeUnits {
    fn unit_len(&self) -> usize;
    fn unit_at(&self, i: usize) -> u16;

    #[inline]
    fn unit_at_opt(&self, i: usize) -> Option<u16> {
        if i < self.unit_len() {
            Some(self.unit_at(i))
        } else {
            None
        }
    }

    fn push_prefix(&self, end: usize, out: &mut String);
}

impl CodeUnits for [u8] {
    #[inline]
    fn unit_len(&self) -> usize {
        self.len()
    }

    #[inline]
    fn unit_at(&self, i: usize) -> u16 {
        self[i] as u16
    }

    /// ASCII only: bytes are their own code units.
    fn push_prefix(&self, end: usize, out: &mut String) {
        out.push_str(std::str::from_utf8(&self[..end]).unwrap_or_default());
    }
}

impl CodeUnits for [u16] {
    #[inline]
    fn unit_len(&self) -> usize {
        self.len()
    }

    #[inline]
    fn unit_at(&self, i: usize) -> u16 {
        self[i]
    }

    fn push_prefix(&self, end: usize, out: &mut String) {
        out.push_str(&String::from_utf16_lossy(&self[..end]));
    }
}

// --- the state machine -------------------------------------------------------

const QUOTE: u16 = b'"' as u16;
const BACKSLASH: u16 = b'\\' as u16;
const U_ESCAPE: u16 = b'u' as u16;
const LBRACE: u16 = b'{' as u16;
const LBRACKET: u16 = b'[' as u16;
const RBRACE: u16 = b'}' as u16;
const RBRACKET: u16 = b']' as u16;
const COMMA: u16 = b',' as u16;
const COLON: u16 = b':' as u16;

#[inline]
fn push_closers(stack: &[u8], out: &mut String) {
    for &open in stack.iter().rev() {
        out.push(if open == b'{' { '}' } else { ']' });
    }
}

/// Returns the closed JSON prefix, mirroring the JavaScript byte for byte.
fn closed_prefix<U: CodeUnits + ?Sized>(units: &U) -> String {
    // `{` / `[` of the open containers, as ASCII bytes.
    let mut stack: Vec<u8> = Vec::with_capacity(16);
    // The stack at the last point that closes into valid JSON.
    let mut safe_stack: Vec<u8> = Vec::new();
    let mut safe_end: usize = 0;
    let mut in_string = false;
    let mut string_is_value = false;
    let mut escape_at: i64 = -1;
    // 0 is "no previous structural character".
    let mut previous: u16 = 0;

    let len = units.unit_len();
    let mut i = 0usize;
    while i < len {
        let c = units.unit_at(i);

        if in_string {
            if escape_at >= 0 {
                // A \uXXXX escape spans four more characters.
                if units.unit_at_opt(escape_at as usize + 1) == Some(U_ESCAPE)
                    && (i as i64 - escape_at) < 5
                {
                    i += 1;
                    continue;
                }
                escape_at = -1;
            } else if c == BACKSLASH {
                escape_at = i as i64;
            } else if c == QUOTE {
                in_string = false;
                previous = QUOTE;
                if string_is_value {
                    safe_end = i + 1;
                    safe_stack.clear();
                    safe_stack.extend_from_slice(&stack);
                }
            }
            i += 1;
            continue;
        }

        if c == QUOTE {
            in_string = true;
            string_is_value = stack.last().copied() != Some(b'{') || previous == COLON;
        } else if c == LBRACE || c == LBRACKET {
            stack.push(c as u8);
            previous = c;
            safe_end = i + 1;
            safe_stack.clear();
            safe_stack.extend_from_slice(&stack);
        } else if c == RBRACE || c == RBRACKET {
            // JavaScript's Array#pop on an empty array is a no-op.
            stack.pop();
            previous = c;
            safe_end = i + 1;
            safe_stack.clear();
            safe_stack.extend_from_slice(&stack);
        } else if c == COMMA {
            previous = c;
            safe_end = i;
            safe_stack.clear();
            safe_stack.extend_from_slice(&stack);
        } else if c == COLON {
            previous = c;
        }

        i += 1;
    }

    let mut closed = String::with_capacity(len + 8);
    if in_string && string_is_value {
        let end = if escape_at >= 0 {
            escape_at as usize
        } else {
            len
        };
        units.push_prefix(end, &mut closed);
        closed.push('"');
        push_closers(&stack, &mut closed);
    } else {
        units.push_prefix(safe_end, &mut closed);
        push_closers(&safe_stack, &mut closed);
    }
    closed
}

fn parse(text: &str) -> Option<Value> {
    let closed = if text.is_ascii() {
        closed_prefix(text.as_bytes())
    } else {
        let units: Vec<u16> = text.encode_utf16().collect();
        closed_prefix(units.as_slice())
    };

    if closed.is_empty() {
        return None;
    }

    // JSON.parse throws on anything malformed: an absent value is `undefined`.
    let value: Value = serde_json::from_str(&closed).ok()?;
    if value.is_object() {
        Some(value)
    } else {
        None
    }
}

#[napi(js_name = "parsePartialToolInput", catch_unwind)]
pub fn parse_partial_tool_input(text: String) -> Result<serde_json::Value> {
    Ok(parse(&text).unwrap_or(Value::Null))
}
