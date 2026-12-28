use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::db::{Database, sql_error};
use crate::web_auth::LoginProfile;

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedAccount {
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub card_id: String,
}

fn parse_profile(text: Option<String>) -> Result<Option<LoginProfile>, String> {
    text.map(|text| text.parse()).transpose()
}

impl Database {
    pub fn login_profile(&self, puuid: &str) -> Result<Option<LoginProfile>, String> {
        let text = self
            .connection
            .query_row("SELECT login_profile FROM accounts WHERE puuid = ?1", params![puuid], |row| row.get(0))
            .optional()
            .map_err(sql_error)?;
        parse_profile(text.flatten())
    }

    pub fn latest_account(&self) -> Result<Option<String>, String> {
        self.connection
            .query_row("SELECT puuid FROM accounts ORDER BY last_used_at DESC LIMIT 1", [], |row| row.get(0))
            .optional()
            .map_err(sql_error)
    }

    pub fn latest_login_profile(&self) -> Result<Option<LoginProfile>, String> {
        let text = self
            .connection
            .query_row(
                "SELECT login_profile FROM accounts WHERE login_profile IS NOT NULL
                 ORDER BY last_used_at DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(sql_error)?;
        parse_profile(text)
    }

    pub fn remember_account(
        &mut self,
        puuid: &str,
        profile: Option<LoginProfile>,
        used_at: i64,
    ) -> Result<Option<LoginProfile>, String> {
        let previous = self.login_profile(puuid)?;
        let profile_text = profile.map(|profile| profile.to_string());
        let transaction = self.connection.transaction().map_err(sql_error)?;
        transaction
            .execute(
                "UPDATE accounts SET login_profile = NULL WHERE login_profile = ?1 AND puuid != ?2",
                params![profile_text, puuid],
            )
            .map_err(sql_error)?;
        transaction
            .execute(
                "INSERT INTO accounts (puuid, login_profile, last_used_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(puuid) DO UPDATE SET
                    login_profile = COALESCE(excluded.login_profile, login_profile),
                    last_used_at = excluded.last_used_at",
                params![puuid, profile_text, used_at],
            )
            .map_err(sql_error)?;
        transaction.commit().map_err(sql_error)?;
        Ok(previous.filter(|previous| profile.is_some_and(|profile| profile != *previous)))
    }

    pub fn describe_account(&self, account: &SavedAccount) -> Result<(), String> {
        self.connection
            .execute(
                "UPDATE accounts SET game_name = ?2, tag_line = ?3, card_id = ?4 WHERE puuid = ?1",
                params![account.puuid, account.game_name, account.tag_line, account.card_id],
            )
            .map_err(sql_error)?;
        Ok(())
    }

    pub fn list_accounts(&self) -> Result<Vec<SavedAccount>, String> {
        let mut statement = self
            .connection
            .prepare("SELECT puuid, game_name, tag_line, card_id FROM accounts ORDER BY last_used_at DESC")
            .map_err(sql_error)?;
        let accounts = statement
            .query_map([], |row| {
                Ok(SavedAccount {
                    puuid: row.get(0)?,
                    game_name: row.get(1)?,
                    tag_line: row.get(2)?,
                    card_id: row.get(3)?,
                })
            })
            .map_err(sql_error)?;
        accounts.collect::<Result<Vec<_>, _>>().map_err(sql_error)
    }

    pub fn remove_account(&self, puuid: &str) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM accounts WHERE puuid = ?1", params![puuid])
            .map_err(sql_error)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    const FIRST: LoginProfile = LoginProfile::Isolated(1);
    const SECOND: LoginProfile = LoginProfile::Isolated(2);

    fn database() -> Database {
        Database::open(Path::new(":memory:")).unwrap()
    }

    #[test]
    fn should_pick_last_used_login_when_several_accounts_are_saved() {
        let mut database = database();
        database.remember_account("main", Some(FIRST), 1).unwrap();
        database.remember_account("smurf", Some(SECOND), 2).unwrap();
        assert_eq!(database.latest_login_profile().unwrap(), Some(SECOND));
        database.remember_account("main", Some(FIRST), 3).unwrap();
        assert_eq!(database.latest_login_profile().unwrap(), Some(FIRST));
        assert_eq!(database.list_accounts().unwrap()[0].puuid, "main");
    }

    #[test]
    fn should_keep_web_login_when_account_connects_through_riot_client() {
        let mut database = database();
        database.remember_account("main", Some(FIRST), 1).unwrap();
        assert_eq!(database.remember_account("main", None, 2).unwrap(), None);
        assert_eq!(database.login_profile("main").unwrap(), Some(FIRST));
    }

    #[test]
    fn should_return_old_login_when_account_signs_in_again_elsewhere() {
        let mut database = database();
        database.remember_account("main", Some(FIRST), 1).unwrap();
        assert_eq!(database.remember_account("main", Some(SECOND), 2).unwrap(), Some(FIRST));
    }

    #[test]
    fn should_detach_login_when_another_account_takes_it_over() {
        let mut database = database();
        database.remember_account("main", Some(FIRST), 1).unwrap();
        database.remember_account("smurf", Some(FIRST), 2).unwrap();
        assert_eq!(database.login_profile("main").unwrap(), None);
        assert_eq!(database.login_profile("smurf").unwrap(), Some(FIRST));
    }

    #[test]
    fn should_leave_other_accounts_when_one_is_removed() {
        let mut database = database();
        database.remember_account("main", Some(FIRST), 1).unwrap();
        database.remember_account("smurf", Some(SECOND), 2).unwrap();
        database.remove_account("smurf").unwrap();
        assert_eq!(database.latest_login_profile().unwrap(), Some(FIRST));
    }
}
