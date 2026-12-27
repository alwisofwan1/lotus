//! Which Canvas Project is active, and when each one was last opened.

use crate::codecanvas_store::{now_ms, CodeCanvasStoreResult, STATE_KEY};
use rusqlite::{params, Connection};

/// Makes a project the active one and stamps it as opened now. The project menu, ⌘K and the phone
/// all sort by that stamp, and switching projects is the way a project is opened most of the time.
pub fn set_active_project(
    connection: &Connection,
    project_id: Option<&str>,
) -> CodeCanvasStoreResult<()> {
    let now = now_ms();
    connection.execute(
        "INSERT INTO codecanvas_state (key, active_project_id, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET active_project_id = excluded.active_project_id, updated_at = excluded.updated_at",
        params![STATE_KEY, project_id, now],
    )?;
    connection.execute(
        "UPDATE codecanvas_projects SET last_opened_at = ?1 WHERE id = ?2",
        params![now, project_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::codecanvas_store::{get_index, open_project, open_store, set_active_project};

    #[test]
    fn switching_to_a_project_stamps_it_as_opened_and_leaves_the_others_alone() {
        let dir = tempfile::tempdir().expect("temp dir");
        let connection = open_store(&dir.path().join("codecanvas.sqlite3")).expect("open store");
        let first = open_project(&connection, "/tmp/first").expect("first").meta.id;
        open_project(&connection, "/tmp/second").expect("second");
        connection
            .execute("UPDATE codecanvas_projects SET last_opened_at = 1", [])
            .expect("age both");

        set_active_project(&connection, Some(&first)).expect("switch");

        let index = get_index(&connection).expect("index");
        assert_eq!(index.active_project_id.as_deref(), Some(first.as_str()));
        for project in index.projects {
            assert_eq!(project.last_opened_at > 1, project.id == first);
        }
        set_active_project(&connection, None).expect("no project");
        assert_eq!(get_index(&connection).unwrap().active_project_id, None);
    }
}
