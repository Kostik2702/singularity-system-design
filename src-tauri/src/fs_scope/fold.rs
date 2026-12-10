use std::path::Path;

/// How far `fold` goes, see there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Folding {
  Exact,
  Collapsed,
}

/// Both foldings, in the order they are tried: a name is the same as another when either says so.
pub(crate) const FOLDINGS: [Folding; 2] = [Folding::Exact, Folding::Collapsed];

/// Stands for a run of non-ASCII characters in the second folding, see `fold`. A noncharacter, so that no
/// real name contains it.
const NON_ASCII: char = '\u{FFFF}';

/// Combining marks and characters that file systems ignore or that do not show: dropped by `fold`, because
/// `.persi` + U+0307 + `sted-scope` is not the same name for the code but looks like one and is cheap to
/// refuse. HFS+ ignores the format characters outright; APFS and ext4 casefold compare after decomposition.
fn is_ignorable(c: char) -> bool {
  matches!(c,
    '\u{00AD}' | '\u{0300}'..='\u{036F}' | '\u{180B}'..='\u{180E}' | '\u{1AB0}'..='\u{1AFF}'
    | '\u{1DC0}'..='\u{1DFF}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}'
    | '\u{2060}'..='\u{206F}' | '\u{20D0}'..='\u{20FF}' | '\u{FE00}'..='\u{FE0F}'
    | '\u{FE20}'..='\u{FE2F}' | '\u{FEFF}')
}

/// ASCII characters that the file system of a share stands in for with a private-use code point (the table
/// of "Services for Macintosh", SFM; Linux `cifs` `SFM_*` in fs/smb/client/cifs_unicode.h, Samba
/// `vfs_catia`, and what macOS does on exFAT and SMB): U+F001..U+F01F are the control characters
/// U+0001..U+001F, U+F020..U+F029 are `"` `*` `:` `<` `>` `?` `\` `|`, a trailing space and a trailing dot.
/// A name written with them is the same file as the name with the plain characters.
fn sfm_stand_in(c: char) -> Option<char> {
  const NAMED: [char; 10] = ['"', '*', ':', '<', '>', '?', '\\', '|', ' ', '.'];
  match c {
    '\u{F001}'..='\u{F01F}' => char::from_u32(c as u32 - 0xF000),
    '\u{F020}'..='\u{F029}' => Some(NAMED[c as usize - 0xF020]),
    _ => None,
  }
}

/// The name as the file systems compare it, or more coarsely: what two spellings that a case-insensitive or
/// normalization-insensitive file system may take for one file have in common. Per character:
/// - ASCII letters lower case;
/// - the full-width forms U+FF01..U+FF5E become their ASCII counterparts (no file system known to me
///   equates them, a refusal for a false match is accepted);
/// - the private-use stand-ins of the SFM table become the ASCII character they stand for, see `sfm_stand_in`;
/// - U+037E and U+1FEF, whose canonical decomposition (what APFS compares after) is `;` and `` ` ``;
/// - anything else upper case, then lower case, twice: `str::to_uppercase` / `to_lowercase` are the full
///   Unicode mappings with the special casing, so `ſ` → `s`, `K` (Kelvin) → `k`, `ı` → `i`, `ß` and `ẞ` →
///   `ss`, `ﬁ` → `fi`, `ﬆ` → `st`, `İ` → `i` + U+0307. Twice, because `ẞ` is lower-cased to `ß` first;
/// - `is_ignorable` characters are dropped.
///
/// With `Folding::Collapsed` every run of what is still not ASCII becomes one `NON_ASCII`: names that differ
/// only in the form of a non-ASCII letter (`й` against `и` + U+0306) are then equal, which full normalization
/// would decide without a table. The price is that all-non-ASCII names look alike to a pattern that has one.
pub(crate) fn fold(text: &str, folding: Folding) -> String {
  fold_with(text, folding, false)
}

/// `fold` of a glob pattern: an ASCII `*`, `?`, `[` or `]` that a full-width or SFM character became is
/// written as a class of one (`[*]`), so that it stays the character and does not turn into a wildcard (or
/// into a pattern that does not compile) that the pattern never had.
fn fold_pattern(pattern: &str, folding: Folding) -> String {
  fold_with(pattern, folding, true)
}

fn fold_with(text: &str, folding: Folding, pattern: bool) -> String {
  let collapse = folding == Folding::Collapsed;
  let mut out = String::with_capacity(text.len());
  // `stand_in`: the character is the ASCII one a non-ASCII character stands for.
  let mut push = |c: char, stand_in: bool| {
    if !c.is_ascii() && collapse {
      if !out.ends_with(NON_ASCII) {
        out.push(NON_ASCII);
      }
    } else if stand_in && pattern && matches!(c, '*' | '?' | '[' | ']') {
      out.extend(['[', c, ']']);
    } else {
      out.push(c);
    }
  };
  for c in text.chars() {
    match c {
      _ if c.is_ascii() => push(c.to_ascii_lowercase(), false),
      '\u{FF01}'..='\u{FF5E}' => {
        push(char::from_u32(c as u32 - 0xFEE0).map_or(c, |a| a.to_ascii_lowercase()), true)
      }
      '\u{F001}'..='\u{F029}' => push(sfm_stand_in(c).map_or(c, |a| a.to_ascii_lowercase()), true),
      '\u{037E}' => push(';', false),
      '\u{1FEF}' => push('`', false),
      _ => {
        let once = c.to_uppercase().flat_map(char::to_lowercase);
        for folded in once.flat_map(|c| c.to_uppercase().flat_map(char::to_lowercase)) {
          if !is_ignorable(folded) {
            push(folded, false);
          }
        }
      }
    }
  }
  out
}

/// Whether `path` matches a pattern after both are folded (`fold`, in both `FOLDINGS`). A folded
/// pattern that no longer compiles counts as a match: refusing too much is allowed, letting one through is
/// not. The path is taken as text, a part that is not UTF-8 becomes U+FFFD, which only makes it coarser.
pub(super) fn matches_folded<'a>(
  patterns: impl IntoIterator<Item = &'a glob::Pattern>,
  path: &Path,
  options: glob::MatchOptions,
) -> bool {
  let path = path.to_string_lossy();
  let patterns: Vec<&glob::Pattern> = patterns.into_iter().collect();
  FOLDINGS.into_iter().any(|folding| {
    let path = fold(&path, folding);
    patterns.iter().any(|pattern| {
      glob::Pattern::new(&fold_pattern(pattern.as_str(), folding))
        .map_or(true, |folded| folded.matches_with(&path, options))
    })
  })
}

#[cfg(test)]
mod tests {
  use super::*;

  // Folding: the characters below were checked against std (`char::to_uppercase` / `to_lowercase`).

  #[test]
  fn folding_maps_what_file_systems_take_for_one_letter_to_that_letter() {
    let cases: [(&str, &str); 24] = [
      ("\u{017F}", "s"),    // ſ, long s: upper case is S
      ("\u{212A}", "k"),    // K, Kelvin sign: lower case is k
      ("\u{0131}", "i"),    // ı, dotless i: upper case is I
      ("\u{0130}", "i"),    // İ: lower case is i + U+0307, and the mark is dropped
      ("\u{00DF}", "ss"),   // ß
      ("\u{1E9E}", "ss"),   // ẞ: ß first, then ss
      ("\u{FB00}", "ff"),   // ﬀ
      ("\u{FB01}", "fi"),   // ﬁ
      ("\u{FB02}", "fl"),   // ﬂ
      ("\u{FB03}", "ffi"),  // ﬃ
      ("\u{FB04}", "ffl"),  // ﬄ
      ("\u{FB05}", "st"),   // ﬅ, long s t
      ("\u{FB06}", "st"),   // ﬆ
      ("\u{FF53}", "s"),    // ｓ, full-width
      ("\u{FF33}", "s"),    // Ｓ, full-width capital
      ("\u{FF0D}", "-"),    // －, full-width hyphen
      ("\u{FF0E}", "."),    // ．, full-width full stop
      ("\u{037E}", ";"),    // Greek question mark, canonically `;`
      ("\u{1FEF}", "`"),    // Greek varia, canonically a grave accent
      ("s\u{0307}", "s"),   // s + combining dot above
      ("s\u{200D}c", "sc"), // zero width joiner
      ("s\u{00AD}c", "sc"), // soft hyphen
      ("S", "s"),
      (".Persisted-SCOPE", ".persisted-scope"),
    ];
    for (raw, folded) in cases {
      assert_eq!(fold(raw, Folding::Exact), folded, "{raw:?}");
      assert_eq!(fold(raw, Folding::Collapsed), folded, "{raw:?} collapsed");
    }
    // What is not ASCII after that stays in the first folding and is one stand-in per run in the second.
    assert_eq!(fold("Схема 1.json", Folding::Exact), "схема 1.json");
    assert_eq!(fold("Схема 1.json", Folding::Collapsed), format!("{NON_ASCII} 1.json"));
    assert_eq!(fold("\u{0439}", Folding::Collapsed), fold("\u{0438}\u{0306}", Folding::Collapsed));
    assert_ne!(fold("\u{0439}", Folding::Exact), fold("\u{0438}\u{0306}", Folding::Exact));
  }

  fn forbidden_by(pattern: &str, path: &str) -> bool {
    let pattern = glob::Pattern::new(pattern).expect("pattern");
    let options = glob::MatchOptions {
      require_literal_separator: true,
      require_literal_leading_dot: false,
      ..Default::default()
    };
    matches_folded([&pattern], Path::new(path), options)
  }

  #[test]
  fn folded_matching_catches_the_spellings_of_a_forbidden_name() {
    assert!(forbidden_by("/c/.persisted-scope", "/c/.persi\u{017F}ted-\u{017F}cope"));
    assert!(forbidden_by("/c/.token-key", "/c/.token-\u{212A}ey"));
    assert!(forbidden_by("/c/.past", "/c/.pa\u{FB05}"));
    assert!(forbidden_by("/c/.office", "/c/.o\u{FB03}ce"));
    assert!(forbidden_by("/c/.strasse", "/c/.stra\u{00DF}e"));
    assert!(forbidden_by("/c/.strasse", "/c/.stra\u{1E9E}e"));
    assert!(forbidden_by("/c/.iris", "/c/.\u{0130}r\u{0131}\u{017F}"));
    assert!(forbidden_by("/c/.libre", "/c/.\u{FF4C}\u{FF49}bre"));
    // A non-ASCII name of the pattern: other case, and the other form of the letter.
    assert!(forbidden_by("/c/\u{0437}\u{0430}\u{0439}", "/c/\u{0417}\u{0410}\u{0419}"));
    assert!(forbidden_by("/c/\u{0437}\u{0430}\u{0439}", "/c/\u{0437}\u{0430}\u{0438}\u{0306}"));
    // Folders count too, not only the last name.
    assert!(forbidden_by("/c/secret/**", "/c/\u{017F}ecret/a/b.json"));
    // The wildcards of the pattern keep working.
    assert!(forbidden_by("/c/.persisted-*", "/c/.persi\u{017F}ted-x"));
    // Names that are other names stay allowed.
    assert!(!forbidden_by("/c/.persisted-scope", "/c/.persisted-scopes"));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/persisted-scope"));
    assert!(!forbidden_by(
      "/c/.persisted-scope",
      "/c/\u{0421}\u{0445}\u{0435}\u{043C}\u{0430}.json"
    ));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/other/.persisted-scope"));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/.persi\u{017F}ted-\u{017F}cope/x"));
  }

  #[test]
  fn a_pattern_that_does_not_compile_once_folded_forbids() {
    // `[U+0301]` is a class of one mark; folded, the mark is gone and `[]` is not a pattern.
    assert!(glob::Pattern::new("/c/[\u{0301}]").is_ok());
    assert!(forbidden_by("/c/[\u{0301}]", "/c/anything"));
  }

  // SSD-146: what the review of SSD-144 found.

  #[test]
  fn folding_maps_the_sfm_stand_ins_to_the_characters_they_stand_for() {
    // The "Services for Macintosh" table: U+F001..U+F01F are U+0001..U+001F, then `" * : < > ? \ |`, a
    // space and a dot. exFAT under macOS gave U+F028 and U+F029 as the space and the dot (measured).
    let named = ['"', '*', ':', '<', '>', '?', '\\', '|', ' ', '.'];
    for (offset, expected) in named.into_iter().enumerate() {
      let stand_in = char::from_u32(0xF020 + offset as u32).expect("char").to_string();
      assert_eq!(fold(&stand_in, Folding::Exact), expected.to_string(), "{stand_in:?}");
      assert_eq!(
        fold(&stand_in, Folding::Collapsed),
        expected.to_string(),
        "{stand_in:?} collapsed"
      );
    }
    for code in 0x01..=0x1F_u32 {
      let stand_in = char::from_u32(0xF000 + code).expect("char").to_string();
      let control = char::from_u32(code).expect("char").to_string();
      assert_eq!(fold(&stand_in, Folding::Exact), control, "U+{:04X}", 0xF000 + code);
    }
    assert_eq!(fold("\u{F029}persisted-scope", Folding::Exact), ".persisted-scope");
    // The neighbours of the table are not in it.
    for other in ["\u{F000}", "\u{F02A}"] {
      assert_eq!(fold(other, Folding::Exact), other);
      assert_eq!(fold(other, Folding::Collapsed), NON_ASCII.to_string());
    }
  }

  /// The ranges `is_ignorable` has to cover: marks and format characters that a file system drops or that
  /// do not show, as `[first, last]`.
  const IGNORABLE: [(u32, u32); 12] = [
    (0x00AD, 0x00AD),
    (0x0300, 0x036F),
    (0x180B, 0x180E),
    (0x1AB0, 0x1AFF),
    (0x1DC0, 0x1DFF),
    (0x200B, 0x200F),
    (0x202A, 0x202E),
    (0x2060, 0x206F),
    (0x20D0, 0x20FF),
    (0xFE00, 0xFE0F),
    (0xFE20, 0xFE2F),
    (0xFEFF, 0xFEFF),
  ];

  #[test]
  fn the_ignorable_characters_are_exactly_these_ranges() {
    for code in 0..=0xFFFF_u32 {
      let Some(c) = char::from_u32(code) else { continue };
      let expected = IGNORABLE.iter().any(|&(first, last)| (first..=last).contains(&code));
      assert_eq!(is_ignorable(c), expected, "U+{code:04X}");
    }
    // Dropped by `fold`, in the middle of a name and at its ends, whatever the form of the second folding.
    for &(first, last) in &IGNORABLE {
      for code in [first, last] {
        let mark = char::from_u32(code).expect("char");
        let spelled = format!("{mark}s{mark}c{mark}");
        assert_eq!(fold(&spelled, Folding::Exact), "sc", "U+{code:04X}");
        assert_eq!(fold(&spelled, Folding::Collapsed), "sc", "U+{code:04X} collapsed");
      }
    }
  }

  #[test]
  fn a_variation_selector_does_not_make_a_name_another_one() {
    assert_eq!(fold("s\u{FE0F}c", Folding::Exact), "sc");
    assert_eq!(fold("s\u{FE00}c", Folding::Exact), "sc");
    assert!(forbidden_by("/c/.persisted-scope", "/c/.persi\u{FE0F}sted-scope"));
  }

  #[test]
  fn both_foldings_are_asked() {
    // `?` is one character in a pattern: the folding that keeps non-ASCII letters tells `яж` from `ж`, the
    // one that makes a run of them one stand-in tells it from nothing at all.
    assert!(forbidden_by("/c/\u{044F}?", "/c/\u{042F}\u{0416}"));
    assert!(forbidden_by("/c/?.json", "/c/\u{044F}\u{0436}.json"));
    assert!(!forbidden_by("/c/\u{044F}?", "/c/\u{044F}\u{0436}\u{0436}"));
  }

  #[test]
  fn a_full_width_or_sfm_metacharacter_in_a_pattern_is_that_character_not_a_wildcard() {
    // Unfolded these patterns are plain names; folded to ASCII they would be a class that does not close and
    // a wildcard, and the pattern that does not compile forbids everything.
    for (pattern, forbidden, other) in [
      ("/c/a\u{FF3B}b/x", "/c/a[b/x", "/c/axb/x"),
      ("/c/a\u{FF3B}b/x", "/c/a\u{FF3B}b/x", "/c/unrelated"),
      ("/c/a\u{FF3D}b/x", "/c/a]b/x", "/c/ab/x"),
      ("/c/a\u{FF0A}\u{FF0A}b", "/c/a**b", "/c/aXXb"),
      ("/c/a\u{FF1F}b", "/c/a?b", "/c/axb"),
      ("/c/a\u{F021}b", "/c/a*b", "/c/axb"),
      ("/c/a\u{F025}b", "/c/a?b", "/c/axb"),
      ("/c/\u{FF3B}*", "/c/[x", "/c/x"),
    ] {
      assert!(forbidden_by(pattern, forbidden), "{pattern:?} against {forbidden:?}");
      assert!(!forbidden_by(pattern, other), "{pattern:?} against {other:?}");
    }
    // The metacharacters that the pattern itself has stay what they are.
    assert!(forbidden_by("/c/a*b", "/c/aXXb"));
    assert!(forbidden_by("/c/a[xy]b", "/c/ayb"));
    assert!(!forbidden_by("/c/a[xy]b", "/c/a[xy]b"));
  }
}
