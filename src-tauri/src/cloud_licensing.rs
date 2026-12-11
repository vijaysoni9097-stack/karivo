//! Engineer Square online registration. Only the public verification key ships.
use crate::licensing::{LicenseManager, LicensePayload, LicenseStatus};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{DateTime, Utc};
use rand::{rngs::OsRng, RngCore};
use reqwest::blocking::Client;
use rsa::{pkcs8::DecodePublicKey, pss::{Signature,VerifyingKey},signature::Verifier,RsaPublicKey};
use rusqlite::{params,OptionalExtension};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{io::Read,time::Duration};
use uuid::Uuid;
const PUBLIC_KEY:&str=include_str!("../licensing/site-public.pem");
#[derive(Serialize,Deserialize,Default)]
#[serde(rename_all="camelCase")]
struct Credential { token:String, installed_at:String, registered:bool, reference:Option<String>, revocation:Option<String> }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct OnlineStatus { registered:bool,reference:Option<String>,pub licence:LicenseStatus }
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Contact { customer_name:String,email:String,phone:String,business_name:String,consent:bool }
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct SitePayload {kind:String,license_id:String,customer_name:String,installation_id:String,issued_at_utc:DateTime<Utc>,expires_at_utc:DateTime<Utc>,device_id:String,product_id:String}
fn hex(bytes:&[u8])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
#[cfg(not(target_os="windows"))]
fn protect(value:&str)->Result<String>{Ok(value.to_string())}
#[cfg(not(target_os="windows"))]
fn unprotect(value:&str)->Result<String>{Ok(value.to_string())}
#[cfg(target_os="windows")]
pub(crate) mod dpapi {
    use super::*;
    use std::{ffi::c_void,ptr};
    #[repr(C)] struct Blob {size:u32,data:*mut u8}
    #[link(name="crypt32")] extern "system" {
        fn CryptProtectData(input:*const Blob,description:*const u16,entropy:*const Blob,reserved:*mut c_void,prompt:*mut c_void,flags:u32,output:*mut Blob)->i32;
        fn CryptUnprotectData(input:*const Blob,description:*mut *mut u16,entropy:*const Blob,reserved:*mut c_void,prompt:*mut c_void,flags:u32,output:*mut Blob)->i32;
    }
    #[link(name="kernel32")] extern "system" {fn LocalFree(data:*mut c_void)->*mut c_void;}
    pub fn transform(bytes:&[u8],encrypt:bool)->Result<Vec<u8>> {
        let input=Blob{size:bytes.len().try_into()?,data:bytes.as_ptr() as *mut u8};let mut output=Blob{size:0,data:ptr::null_mut()};
        let success=unsafe{if encrypt{CryptProtectData(&input,ptr::null(),ptr::null(),ptr::null_mut(),ptr::null_mut(),1,&mut output)}else{CryptUnprotectData(&input,ptr::null_mut(),ptr::null(),ptr::null_mut(),ptr::null_mut(),1,&mut output)}};
        ensure!(success!=0,"Windows could not access the protected installation credential.");
        let result=unsafe{std::slice::from_raw_parts(output.data,output.size as usize).to_vec()};unsafe{LocalFree(output.data.cast());}Ok(result)
    }
}
#[cfg(target_os="windows")]
fn protect(value:&str)->Result<String>{Ok(STANDARD.encode(dpapi::transform(value.as_bytes(),true)?))}
#[cfg(target_os="windows")]
fn unprotect(value:&str)->Result<String>{Ok(String::from_utf8(dpapi::transform(&STANDARD.decode(value)?,false)?)?)}

fn verify_site_payload(json:&str,public_key:&str,installation:&str,device:&str,kind:&str)->Result<SitePayload>{
        let value:Value=serde_json::from_str(json)?;let raw=value["payloadJson"].as_str().context("The signed payload is missing.")?;
        ensure!(raw.len()<=8192,"The signed payload is too large.");
        let key=RsaPublicKey::from_public_key_pem(public_key)?;
        let signature=Signature::try_from(STANDARD.decode(value["signature"].as_str().context("Missing signature")?)?.as_slice())?;
        VerifyingKey::<Sha256>::new_with_salt_len(key,32).verify(raw.as_bytes(),&signature).context("This licence signature is invalid.")?;
        let p:SitePayload=serde_json::from_str(raw)?;
        ensure!(p.product_id=="karivo"&&p.kind==kind&&p.installation_id==installation&&p.device_id==device,"This licence belongs to another product or computer.");
        ensure!(p.expires_at_utc>p.issued_at_utc&&!p.customer_name.trim().is_empty(),"Invalid licence dates or customer.");
        Ok(p)
}
impl LicenseManager {
    fn cloud_id(&self)->Result<String>{Ok(hex(&Sha256::digest(self.installation_id()?.as_bytes()))[..32].to_string())}
    fn credential(&self)->Result<Credential>{
        self.conn.execute_batch("CREATE TABLE IF NOT EXISTS cloud_credential(id INTEGER PRIMARY KEY CHECK(id=1),state TEXT NOT NULL)")?;
        let stored:Option<String>=self.conn.query_row("SELECT state FROM cloud_credential WHERE id=1",[],|r|r.get(0)).optional()?;
        if let Some(value)=stored{return Ok(serde_json::from_str(&value)?)}
        let mut bytes=[0;32];OsRng.fill_bytes(&mut bytes);
        let value=Credential{token:protect(&hex(&bytes))?,installed_at:Utc::now().to_rfc3339(),..Default::default()};
        self.save_credential(&value)?;Ok(value)
    }
    fn save_credential(&self,value:&Credential)->Result<()> {
        self.conn.execute("INSERT INTO cloud_credential(id,state) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET state=excluded.state",[serde_json::to_string(value)?])?;Ok(())
    }
    fn request(&self,action:&str,mut body:Value)->Result<Value>{
        let credential=self.credential()?;
        body["productId"]=json!("karivo");body["installationId"]=json!(self.cloud_id()?);body["deviceId"]=json!(self.machine_hash);body["token"]=json!(unprotect(&credential.token)?);
        let client=Client::builder().timeout(Duration::from_secs(20)).redirect(reqwest::redirect::Policy::none()).build()?;
        let mut response=client.post(format!("https://www.engineersquare.in/api/licensing/{action}")).json(&body).send().context("Connect to the internet and try again.")?;
        let success=response.status().is_success();let mut bytes=Vec::new();Read::by_ref(&mut response).take(32769).read_to_end(&mut bytes)?;
        ensure!(bytes.len()<=32768,"The licensing response is too large.");let value:Value=serde_json::from_slice(&bytes)?;
        ensure!(success,"{}",value["message"].as_str().unwrap_or("Licensing is temporarily unavailable."));Ok(value)
    }
    pub fn online_state(&self)->Result<OnlineStatus>{let c=self.credential()?;Ok(OnlineStatus{registered:c.registered,reference:c.reference,licence:self.status()?})}
    pub fn register_online(&mut self,contact:Contact)->Result<OnlineStatus>{
        ensure!(contact.consent,"Agree to register this computer.");
        ensure!(!contact.phone.trim().is_empty(),"Phone number is required.");
        ensure!(!contact.business_name.trim().is_empty(),"Business name is required.");
        let c=self.credential()?;
        let machine=std::env::var(if cfg!(windows){"COMPUTERNAME"}else{"HOSTNAME"}).ok().filter(|v|!v.trim().is_empty()).unwrap_or_else(||{
            if cfg!(target_os="macos"){std::process::Command::new("/bin/hostname").output().ok().map(|o|String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or("Mac".into())}else{"Computer".into()}
        });
        let os=if cfg!(windows){std::process::Command::new("cmd.exe").args(["/c","ver"]).output().ok().map(|o|String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or("Windows".into())}else{std::process::Command::new("/usr/bin/sw_vers").args(["-productVersion"]).output().ok().map(|o|format!("macOS {}",String::from_utf8_lossy(&o.stdout).trim())).unwrap_or("macOS".into())};
        let response=self.request("register",json!({"customerName":contact.customer_name,"email":contact.email,"phone":contact.phone,"businessName":contact.business_name,"consent":true,
            "platform":if cfg!(windows){"windows"}else{"macos"},"machineName":machine,"osVersion":os,"architecture":std::env::consts::ARCH,"appVersion":env!("CARGO_PKG_VERSION"),"installedAt":c.installed_at}))?;
        self.save_credential(&Credential{registered:true,reference:response["id"].as_str().map(str::to_string),..c})?;self.online_state()
    }
    pub fn activate_online(&mut self,code:&str)->Result<OnlineStatus>{
        ensure!(code.len()==5&&code.as_bytes()[0]!=b'0'&&code.bytes().all(|b|b.is_ascii_digit()),"Enter the five-digit code from Engineer Square.");
        let response=self.request("activate",json!({"code":code}))?;self.accept_online(response["licenseJson"].as_str().context("No licence was returned.")?)?;self.online_state()
    }
    fn accept_online(&mut self,json:&str)->Result<()> {
        let next=self.verify_site(json,"license")?;
        let previous:Option<String>=self.conn.query_row("SELECT a.license_json FROM installation i JOIN activations a ON a.license_id=i.active_license_id WHERE i.id=1",[],|r|r.get(0)).optional()?;
        if let Some(previous)=previous { if let Ok(payload)=self.verify_payload(previous.as_bytes()) { if next.issued_at_utc<payload.issued_at_utc{return Ok(())} } }
        let current=self.status()?;
        if current.license_id.as_deref()==Some(next.license_id.as_str()) {return Ok(())}
        if let Some(expires)=current.expires_at_utc{if next.expires_at_utc<expires{return Ok(())}}
        // A reactivation may keep the expiry but has a newly signed ID/date.
        let tx=self.conn.transaction()?;
        tx.execute("INSERT OR IGNORE INTO activations VALUES (?1,?2,?3)",params![next.license_id,json,Utc::now().to_rfc3339()])?;
        tx.execute("UPDATE installation SET active_license_id=?1,last_seen_utc=?2 WHERE id=1",params![next.license_id,Utc::now().to_rfc3339()])?;tx.commit()?;Ok(())
    }
    pub fn refresh_online(&mut self)->Result<OnlineStatus>{
        let mut c=self.credential()?;if !c.registered{return self.online_state()}
        let response=self.request("status",json!({}))?;
        if let Some(proof)=response["revocationJson"].as_str(){self.verify_site(proof,"revocation")?;c.revocation=Some(proof.into());self.save_credential(&c)?;}
        if let Some(json)=response["licenseJson"].as_str(){self.accept_online(json)?;}
        self.online_state()
    }
    pub(crate) fn site_revoked(&self,issued:DateTime<Utc>)->Result<bool>{
        // Existing offline-only installations do not acquire credentials here.
        let exists:bool=self.conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='cloud_credential')",[],|r|r.get(0))?;
        if !exists{return Ok(false)}
        let c=self.credential()?;match c.revocation{Some(json)=>Ok(self.verify_site(&json,"revocation")?.issued_at_utc>=issued),None=>Ok(false)}
    }
    pub(crate) fn verify_site(&self,json:&str,kind:&str)->Result<LicensePayload>{
        let p=verify_site_payload(json,PUBLIC_KEY,&self.cloud_id()?,&self.machine_hash,kind)?;
        Ok(LicensePayload{schema_version:1,product:"karivo".into(),license_id:Uuid::parse_str(&p.license_id)?.to_string(),customer_name:p.customer_name,installation_id:self.installation_id()?,issued_at_utc:p.issued_at_utc,valid_from_utc:p.issued_at_utc,expires_at_utc:p.expires_at_utc})
    }
    pub(crate) fn verify_payload(&self,bytes:&[u8])->Result<LicensePayload>{
        let value:Value=serde_json::from_slice(bytes)?;
        if value.get("payloadJson").is_some(){self.verify_site(std::str::from_utf8(bytes)?,"license")}else{crate::licensing::verify_license(bytes,&self.public_key)}
    }
}

#[cfg(test)]
mod site_tests {
    use super::*;
    const KEY:&str=include_str!("../tests/site-licenses/public.pem");
    const VALID:&str=include_str!("../tests/site-licenses/valid.json");
    #[test]
    fn node_signed_payloads_are_verified_without_reserialization(){
        let installation="1".repeat(32);let device="a".repeat(64);
        let p=verify_site_payload(VALID,KEY,&installation,&device,"license").unwrap();
        assert_eq!(p.customer_name,r#"QA "Shop" & नमस्ते 😀"#);
        assert!(verify_site_payload(include_str!("../tests/site-licenses/wrong-product.json"),KEY,&installation,&device,"license").is_err());
        assert!(verify_site_payload(include_str!("../tests/site-licenses/wrong-device.json"),KEY,&installation,&device,"license").is_err());
        assert!(verify_site_payload(include_str!("../tests/site-licenses/revocation.json"),KEY,&installation,&device,"license").is_err());
        assert!(verify_site_payload(include_str!("../tests/site-licenses/revocation.json"),KEY,&installation,&device,"revocation").is_ok());
        let mut bad:Value=serde_json::from_str(VALID).unwrap();
        bad["payloadJson"]=json!(bad["payloadJson"].as_str().unwrap().replace("QA","Attacker"));
        assert!(verify_site_payload(&bad.to_string(),KEY,&installation,&device,"license").is_err());
    }
}
