//! The skills Lotus ships and writes again on every start, so an update of the app updates them.
//!
//! To add one: put `scripts/lotus-<name>-skill.md` in the repo and one line in [`SKILLS`].

use std::path::Path;

/// Who reads a skill: Claude Code looks in `~/.claude/skills`, Codex in `~/.agents/skills`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum For {
    Claude,
    ClaudeAndCodex,
}

struct Skill {
    /// Its folder, and the `name` in its text.
    name: &'static str,
    text: &'static str,
    readers: For,
}

const SKILLS: &[Skill] = &[
    Skill { name: "lotus-automation", text: crate::mcp_automation::SKILL, readers: For::Claude },
    // ADR-0066: delegate + verify, no Board.
    Skill { name: "swarm", text: include_str!("../../scripts/lotus-swarm-skill.md"), readers: For::ClaudeAndCodex },
    // ADR-0072: the reminders LotusBot keeps, for every agent.
    Skill { name: "lotus-remind", text: include_str!("../../scripts/lotus-remind-skill.md"), readers: For::ClaudeAndCodex },
    // ADR-0074: a way of working the user teaches once, from any chat.
    Skill { name: "lotus-teach", text: include_str!("../../scripts/lotus-teach-skill.md"), readers: For::ClaudeAndCodex },
];

/// Writes them all. One that fails is reported and does not stop the others.
pub fn install() {
    install_in(&crate::paths::claude_dir(), &crate::paths::home_dir().join(".agents"));
}

fn install_in(claude: &Path, codex: &Path) {
    for skill in SKILLS {
        let roots: &[&Path] = if skill.readers == For::Claude { &[claude] } else { &[claude, codex] };
        for root in roots {
            let dir = root.join("skills").join(skill.name);
            let written = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(dir.join("SKILL.md"), skill.text));
            if let Err(e) = written {
                eprintln!("[skills] {} was not installed in {}: {e}", skill.name, dir.display());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_skill_lands_where_its_readers_look() {
        let home = tempfile::tempdir().unwrap();
        let (claude, codex) = (home.path().join(".claude"), home.path().join(".agents"));
        install_in(&claude, &codex);
        for skill in SKILLS {
            let at = |root: &Path| std::fs::read_to_string(root.join("skills").join(skill.name).join("SKILL.md")).ok();
            assert_eq!(at(&claude).as_deref(), Some(skill.text));
            assert_eq!(at(&codex).is_some(), skill.readers == For::ClaudeAndCodex, "{}", skill.name);
            assert!(skill.text.starts_with(&format!("---\nname: {}\ndescription: ", skill.name)), "{}", skill.name);
        }
    }

    /// A tool that is renamed or added must reach its skill too.
    #[test]
    fn a_skill_names_every_tool_it_is_for() {
        let pairs = [
            ("lotus-remind", include_str!("../../scripts/lotus-mcp-remind-tools.mjs"), 3),
            ("lotus-teach", include_str!("../../scripts/lotus-mcp-recipe-tools.mjs"), 4),
        ];
        for (skill, tools, count) in pairs {
            let text = SKILLS.iter().find(|s| s.name == skill).unwrap().text;
            let names: Vec<&str> = tools.split("name: \"").skip(1).filter_map(|t| t.split('"').next()).collect();
            assert_eq!(names.len(), count, "{skill}");
            for name in names {
                assert!(text.contains(&format!("`{name}`")), "{skill} misses {name}");
            }
        }
    }
}
