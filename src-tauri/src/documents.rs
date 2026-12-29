use crate::store::{err, now, validate_with_trusted_bodies, Result, Store};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashSet;

pub fn asset_ids(value: &Value, output: &mut HashSet<String>) {
    match value {
        Value::Object(map) => {
            if let Some(id)=map.get("assetId").and_then(|v|v.as_str()) { if !id.is_empty() { output.insert(id.into()); } }
            for v in map.values() { asset_ids(v,output); }
        },
        Value::Array(values) => for v in values { asset_ids(v,output); },
        _=>{}
    }
}
impl Store {
    pub fn save(&mut self, patch: Value) -> Result<Value> {
        let id=patch["document"]["id"].as_str().ok_or("缺少文档 ID")?.to_string();
        let command=patch["commandId"].as_str().ok_or("缺少命令 ID")?;
        if let Some(revision)=self.db()?.query_row("SELECT revision FROM commands WHERE id=?1 AND doc_id=?2",params![command,id],|r|r.get::<_,i64>(0)).optional().map_err(err)? {
            return Ok(json!({"revision":revision}));
        }
        let existing=self.db()?.query_row("SELECT data FROM documents WHERE id=?1",[&id],|r|r.get::<_,String>(0)).optional().map_err(err)?;
        let revision=existing.as_ref().map(|s|serde_json::from_str::<Value>(s).map(|v|v["revision"].as_i64().unwrap_or(0))).transpose().map_err(err)?.unwrap_or(0);
        if patch["baseRevision"].as_i64()!=Some(revision) { return Err("文档版本已变化，请重新打开以避免覆盖".into()); }
        let upserts=patch["upserts"].as_array().ok_or("缺少节点更新")?;
        let removed_list=patch["removedIds"].as_array().ok_or("删除列表无效")?;
        let mut upserted_ids=HashSet::with_capacity(upserts.len());
        for node in upserts {
            upserted_ids.insert(node["id"].as_str().ok_or("节点 ID 无效")?);
        }
        let mut removed_ids=HashSet::with_capacity(removed_list.len());
        for removed in removed_list {
            removed_ids.insert(removed.as_str().ok_or("删除 ID 无效")?);
        }
        let mut map=serde_json::Map::new();
        if existing.is_some() {
            let mut stmt=self.db()?.prepare("SELECT id,data FROM nodes WHERE doc_id=?1").map_err(err)?;
            for row in stmt.query_map([&id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(err)? {
                let (node_id,raw)=row.map_err(err)?;
                // Skip deserializing old multi-MB payloads that are immediately replaced or deleted by this patch.
                if upserted_ids.contains(node_id.as_str())||removed_ids.contains(node_id.as_str()) {
                    continue;
                }
                map.insert(node_id,serde_json::from_str(&raw).map_err(err)?);
            }
        }
        let mut metadata=patch["document"].clone();
        metadata.as_object_mut().ok_or("文档格式无效")?.remove("nodes");
        for node in upserts {
            let node_id=node["id"].as_str().ok_or("节点 ID 无效")?;
            map.insert(node_id.into(),node.clone());
        }
        metadata["revision"]=json!(revision+1);
        metadata["updatedAt"]=json!(now());
        let mut complete=metadata.clone(); complete["nodes"]=Value::Object(map);
        validate_with_trusted_bodies(&complete,Some(&upserted_ids))?;
        let mut assets=HashSet::new(); asset_ids(&complete,&mut assets);
        let mut total=0u64;
        for asset in &assets {
            let data:String=self.db()?.query_row("SELECT data FROM assets WHERE id=?1",[asset],|r|r.get(0)).map_err(|_|format!("素材不存在：{asset}"))?;
            let data:Value=serde_json::from_str(&data).map_err(err)?;
            total+=data["byteSize"].as_u64().unwrap_or(0);
            let relative=data["relativePath"].as_str().ok_or("素材路径缺失")?;
            if !self.root()?.join(relative).is_file() { return Err("素材文件缺失，保存已取消".into()); }
        }
        if total>500*1024*1024 { return Err("当前文档媒体总量不能超过 500 MiB".into()); }
        crate::store::checkpoint("save_before_transaction");
        let db=self.connection.as_mut().ok_or("资料库未打开")?;
        let tx=db.transaction().map_err(err)?;
        tx.execute("INSERT INTO documents VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at",params![id,metadata.to_string(),now() as i64]).map_err(err)?;
        crate::store::checkpoint("save_after_metadata");
        for node in patch["upserts"].as_array().unwrap() {
            tx.execute("INSERT INTO nodes VALUES(?1,?2,?3) ON CONFLICT(doc_id,id) DO UPDATE SET data=excluded.data",params![id,node["id"].as_str().unwrap(),node.to_string()]).map_err(err)?;
        }
        for node in patch["removedIds"].as_array().unwrap() {
            tx.execute("DELETE FROM nodes WHERE doc_id=?1 AND id=?2",params![id,node.as_str().unwrap()]).map_err(err)?;
        }
        crate::store::checkpoint("save_after_nodes");
        tx.execute("INSERT INTO revisions VALUES(?1,?2,?3)",params![id,revision+1,complete.to_string()]).map_err(err)?;
        tx.execute("DELETE FROM revisions WHERE doc_id=?1 AND revision<?2",params![id,revision]).map_err(err)?;
        tx.execute("INSERT INTO commands VALUES(?1,?2,?3)",params![command,id,revision+1]).map_err(err)?;
        tx.execute("DELETE FROM commands WHERE rowid NOT IN (SELECT rowid FROM commands ORDER BY rowid DESC LIMIT 1000)",[]).map_err(err)?;
        tx.commit().map_err(err)?;
        crate::store::checkpoint("save_after_commit");
        let recent_changed=self.settings.as_ref().and_then(|s|s.recent_id.as_deref())!=Some(id.as_str());
        let warning=if recent_changed {
            if let Some(settings)=&mut self.settings { settings.recent_id=Some(id); }
            self.write_settings().err()
        } else {
            None
        };
        Ok(json!({"revision":revision+1,"warning":warning}))
    }
    pub fn delete_document(&mut self,id:&str)->Result<()> {
        let mut doc_assets=HashSet::new();
        {
            let db=self.db()?;
            let mut stmt=db.prepare("SELECT data FROM nodes WHERE doc_id=?1").map_err(err)?;
            for row in stmt.query_map([id],|r|r.get::<_,String>(0)).map_err(err)? {
                if let Ok(v)=serde_json::from_str::<Value>(&row.map_err(err)?){asset_ids(&v,&mut doc_assets);}
            }
        }
        let mut workspace=self.workspace()?;
        if let Some(tabs)=workspace["openIds"].as_array_mut(){tabs.retain(|tab|tab.as_str()!=Some(id));}
        if let Some(folders)=workspace["documentFolders"].as_object_mut(){folders.remove(id);}
        let tx=self.connection.as_mut().ok_or("资料库未打开")?.transaction().map_err(err)?;
        for table in ["nodes","revisions","commands"] { tx.execute(&format!("DELETE FROM {table} WHERE doc_id=?1"),[id]).map_err(err)?; }
        tx.execute("DELETE FROM documents WHERE id=?1",[id]).map_err(err)?;
        tx.execute("INSERT INTO workspace(id,data) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET data=excluded.data",[workspace.to_string()]).map_err(err)?;
        tx.commit().map_err(err)?;
        if let Some(settings)=&mut self.settings {if settings.recent_id.as_deref()==Some(id){settings.recent_id=None;let _=self.write_settings();}}
        if !doc_assets.is_empty() { let _=self.purge_unused_assets(Some(doc_assets.into_iter().collect())); }
        Ok(())
    }
    pub fn referenced_asset_ids(&self)->Result<HashSet<String>> {
        let mut used=HashSet::new();
        let db=self.db()?;
        let mut stmt=db.prepare("SELECT data FROM nodes").map_err(err)?;
        for row in stmt.query_map([],|r|r.get::<_,String>(0)).map_err(err)? {
            let v:Value=serde_json::from_str(&row.map_err(err)?).map_err(err)?;
            asset_ids(&v,&mut used);
        }
        Ok(used)
    }
    pub fn unused_assets_summary(&self)->Result<Value> {
        let used=self.referenced_asset_ids()?;
        let root=self.root()?;
        let mut stmt=self.db()?.prepare("SELECT id,data FROM assets").map_err(err)?;
        let mut total_count=0u64; let mut total_bytes=0u64;
        let mut unused_count=0u64; let mut unused_bytes=0u64;
        for row in stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(err)? {
            let (id,raw)=row.map_err(err)?;
            let asset:Value=serde_json::from_str(&raw).map_err(err)?;
            let mut size=asset["byteSize"].as_u64().unwrap_or(0);
            if let Some(rel)=asset["relativePath"].as_str(){if let Ok(m)=std::fs::metadata(root.join(rel)){size=m.len();}}
            if let Some(thumb)=asset["thumbnailPath"].as_str(){if let Ok(m)=std::fs::metadata(root.join(thumb)){size+=m.len();}}
            total_count+=1; total_bytes+=size;
            if !used.contains(&id){unused_count+=1;unused_bytes+=size;}
        }
        Ok(json!({"unusedCount":unused_count,"unusedBytes":unused_bytes,"totalCount":total_count,"totalBytes":total_bytes}))
    }
    pub fn purge_unused_assets(&mut self,candidate_ids:Option<Vec<String>>)->Result<Value> {
        let used=self.referenced_asset_ids()?;
        let filter:Option<HashSet<String>>=candidate_ids.map(|items|items.into_iter().collect());
        let root=self.root()?.to_path_buf();
        let mut to_remove:Vec<(String,Option<String>,Option<String>,u64)>=Vec::new();
        {
            let mut stmt=self.db()?.prepare("SELECT id,data FROM assets").map_err(err)?;
            for row in stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(err)? {
                let (id,raw)=row.map_err(err)?;
                if used.contains(&id){continue;}
                if let Some(allowed)=&filter {if !allowed.contains(&id){continue;}}
                let asset:Value=serde_json::from_str(&raw).unwrap_or(Value::Null);
                let rel=asset["relativePath"].as_str().map(str::to_owned);
                let thumb=asset["thumbnailPath"].as_str().map(str::to_owned);
                let recorded_size=asset["byteSize"].as_u64().unwrap_or(0);
                to_remove.push((id,rel,thumb,recorded_size));
            }
        }
        if to_remove.is_empty() {
            return Ok(json!({"purgedIds":[],"purgedCount":0,"freedBytes":0}));
        }
        let tx=self.connection.as_mut().ok_or("资料库未打开")?.transaction().map_err(err)?;
        for (id,_,_,_) in &to_remove {
            tx.execute("DELETE FROM assets WHERE id=?1",[id]).map_err(err)?;
        }
        tx.commit().map_err(err)?;
        let mut freed_bytes=0u64;
        let mut purged_ids=Vec::with_capacity(to_remove.len());
        for (id,rel,thumb,recorded_size) in to_remove {
            let mut item_freed=0u64;
            for (folder,path_opt) in [("assets",rel),("thumbs",thumb)] {
                if let Some(relative)=path_opt {
                    if relative.starts_with(&format!("{folder}/")) && !relative.contains("..") && !relative.contains('\\') {
                        let target=root.join(&relative);
                        if let Ok(meta)=std::fs::metadata(&target) {
                            let len=meta.len();
                            if std::fs::remove_file(&target).is_ok(){item_freed+=len;}
                        }
                    }
                }
            }
            if item_freed==0 { item_freed=recorded_size; }
            freed_bytes+=item_freed;
            purged_ids.push(id);
        }
        Ok(json!({"purgedIds":purged_ids,"purgedCount":purged_ids.len(),"freedBytes":freed_bytes}))
    }
}
