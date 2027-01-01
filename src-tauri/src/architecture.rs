use crate::store::{err,Result,Store};
use rusqlite::OptionalExtension;
use serde_json::Value;

pub fn validate_document(doc:&Value)->Result<()> {
    if !doc["title"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=200)
        || !doc["nodes"].as_array().is_some_and(|a|a.len()<=5000)
        || !doc["edges"].as_array().is_some_and(|a|a.len()<=15000) {return Err("架构文档格式无效".into());}
    Ok(())
}
impl Store {
    fn architecture_table(&self)->Result<()> {
        self.db()?.execute_batch("CREATE TABLE IF NOT EXISTS architecture_workspace(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);").map_err(err)
    }
    pub fn load_architectures(&self)->Result<Value> {
        self.architecture_table()?;
        let data:Option<String>=self.db()?.query_row("SELECT data FROM architecture_workspace WHERE id=1",[],|r|r.get(0)).optional().map_err(err)?;
        match data {Some(s)=>serde_json::from_str(&s).map_err(err),None=>Ok(Value::Null)}
    }
    pub fn save_architectures(&self,library:Value)->Result<()> {
        if library["schemaVersion"]!=1{return Err("不支持的架构资料版本".into());}
        let docs=library["documents"].as_array().filter(|a|a.len()<=200).ok_or("架构文档列表无效")?;
        let active=library["activeId"].as_str().ok_or("架构文档引用无效")?;
        let mut ids=std::collections::HashSet::new();
        for doc in docs {validate_document(doc)?;let id=doc["id"].as_str().filter(|s|!s.is_empty()&&s.len()<=128).ok_or("架构文档 ID 无效")?;if !ids.insert(id){return Err("架构文档 ID 重复".into());}}
        if !ids.contains(active){return Err("当前架构文档不存在".into());}
        let data=serde_json::to_string(&library).map_err(err)?;
        if data.len()>16*1024*1024{return Err("架构资料超过 16 MiB，请拆分文档".into());}
        self.architecture_table()?;
        self.db()?.execute("INSERT INTO architecture_workspace(id,data) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET data=excluded.data",[data]).map_err(err)?;
        Ok(())
    }
}
