//! Parses the YAML front matter of `.project-metadata.mdx`, the file projects-cli writes.
//! A repo counts as initialized when this parses.

use std::fmt;

use serde::{Deserialize, Serialize};

/// Fields from projects-cli's `.project-schema.json`. Required there = non-Option here.
/// Unknown fields (e.g. `lastUpdated`) are ignored.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Metadata {
    pub title: String,
    pub category: String,
    #[serde(rename = "type")]
    pub kind: Kind,
    pub status: Status,
    pub technologies: Vec<String>,
    #[serde(default)]
    pub images: Images,
    pub age: Option<String>,
    pub repository: Option<String>,
    pub demo: Option<String>,
    pub videos: Option<Vec<String>>,
    pub industry: Option<String>,
    pub timeline: Option<String>,
    pub details: Option<Vec<String>>,
    /// Not in projects-cli's schema: the mod's slug, id or URL on Modrinth.
    pub modrinth: Option<String>,
    /// `false` leaves the project out of the owner's portfolio.
    pub portfolio: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Featured,
    Small,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Active,
    Archived,
    InProgress,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Images {
    pub cover: Option<String>,
    /// projects-cli writes `gallery:` with nothing after it, which YAML reads as null.
    pub gallery: Option<Vec<String>>,
}

#[derive(Debug, PartialEq)]
pub enum MetaError {
    /// The repo has no `.project-metadata.mdx`.
    Missing,
    /// The file doesn't start with a `---` front matter block.
    NoFrontMatter,
    /// The front matter is not valid YAML or breaks the schema (missing field, bad enum value).
    Invalid(String),
}

impl fmt::Display for MetaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing => write!(f, "no .project-metadata.mdx; run `bunx da-proj --init`"),
            Self::NoFrontMatter => write!(f, ".project-metadata.mdx has no --- front matter"),
            Self::Invalid(e) => write!(f, ".project-metadata.mdx is invalid: {e}"),
        }
    }
}

impl std::error::Error for MetaError {}

/// Parses the file's text; `None` means the file doesn't exist (GitHub returned no blob).
pub fn parse(file: Option<&str>) -> Result<Metadata, MetaError> {
    let text = file.ok_or(MetaError::Missing)?;
    let yaml = front_matter(text).ok_or(MetaError::NoFrontMatter)?;
    serde_yaml::from_str(yaml).map_err(|e| MetaError::Invalid(e.to_string()))
}

/// `text` with these images and everything else as it was, comments included. The error is
/// a message for the user.
pub fn set_images(text: &str, images: &Images) -> Result<String, String> {
    let mut want = parse(Some(text)).map_err(|e| e.to_string())?;
    let yaml = front_matter(text).unwrap_or_default();
    // A JSON string is also a YAML one, so odd names get quotes and plain ones stay plain.
    let value = |p: &String| {
        let plain = p
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/-_.".contains(c));
        if plain { p.clone() } else { format!("{p:?}") }
    };
    let mut block = "images:\n".to_string();
    if let Some(cover) = &images.cover {
        block += &format!("  cover: {}\n", value(cover));
    }
    match images.gallery.as_deref() {
        None | Some([]) => block += "  gallery: []\n",
        Some(gallery) => {
            block += "  gallery:\n";
            for path in gallery {
                block += &format!("    - {}\n", value(path));
            }
        }
    }

    let mut out = String::new();
    let (mut inside, mut found) = (false, false);
    for line in yaml.split_inclusive('\n') {
        if line.starts_with("images:") {
            (inside, found) = (true, true);
            out += &block;
        } else if !inside || !(line.starts_with([' ', '\t']) || line.trim().is_empty()) {
            inside = false;
            out += line;
        }
    }
    if !found {
        out += &block;
    }
    let new = text.replacen(yaml, &out, 1);
    // Written by hand, the block can have a shape this doesn't know.
    want.images = images.clone();
    match parse(Some(&new)) {
        Ok(got) if got == want => Ok(new),
        _ => Err("can't change `images` in .project-metadata.mdx. Edit it by hand".into()),
    }
}

/// The text between the opening `---` line and the next `---` line.
fn front_matter(text: &str) -> Option<&str> {
    let text = text.trim_start_matches('\u{feff}');
    let rest = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))?;
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return Some(&rest[..offset]);
        }
        offset += line.len();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    // Same shape as projects-cli's own .project-metadata.mdx.
    const VALID: &str = "---
title: \"projects-cli\"
category: \"cli\"
type: \"small\"
status: \"in-progress\"
lastUpdated: \"2026-01-14\"
technologies:
  - bun
  - TypeScript
images:
  cover: /proj-images/cover.png
  gallery:
---

# projects-cli
";

    #[test]
    fn valid() {
        let m = parse(Some(VALID)).unwrap();
        assert_eq!(m.title, "projects-cli");
        assert_eq!(m.kind, Kind::Small);
        assert_eq!(m.status, Status::InProgress);
        assert_eq!(m.technologies, ["bun", "TypeScript"]);
        assert_eq!(m.images.cover.as_deref(), Some("/proj-images/cover.png"));
        assert_eq!(m.images.gallery, None);
    }

    #[test]
    fn crlf_line_endings() {
        assert!(parse(Some(&VALID.replace('\n', "\r\n"))).is_ok());
    }

    #[test]
    fn missing_field() {
        let text = VALID.replace("category: \"cli\"\n", "");
        match parse(Some(&text)) {
            Err(MetaError::Invalid(e)) => assert!(e.contains("category"), "{e}"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn bad_enum_value() {
        let text = VALID.replace("type: \"small\"", "type: \"huge\"");
        assert!(matches!(parse(Some(&text)), Err(MetaError::Invalid(_))));
    }

    #[test]
    fn missing_file() {
        assert_eq!(parse(None), Err(MetaError::Missing));
    }

    #[test]
    fn no_front_matter() {
        assert_eq!(
            parse(Some("# just markdown\n")),
            Err(MetaError::NoFrontMatter)
        );
        assert_eq!(
            parse(Some("---\ntitle: x\n")),
            Err(MetaError::NoFrontMatter)
        );
    }
}
