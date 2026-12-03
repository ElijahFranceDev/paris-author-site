"use strict";
const {text,url,EVENTS}=require("./pmf-network");
const STATES=["Proposed","Under review","Planning","Confirmed","Ready","Completed","Cancelled","Declined"];
const FORMATS=["In person","Virtual","Hybrid"];
const TASKS=[["Confirm event details","Author"],["Confirm venue or virtual platform","Bookseller"],["Agree on featured titles and quantities","Author"],["Prepare promotional materials","Author"],["Promote event","Bookseller"],["Confirm final logistics","Bookseller"],["Record event results","Author"]];
function date(v){if(!v)return "";if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw Error("Enter a valid date.");return v;}
function time(v){if(!v)return "";if(typeof v!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw Error("Enter a valid time.");return v;}
function integer(v,max){if(v===""||v==null)return null;const n=Number(v);if(!Number.isSafeInteger(n)||n<0||n>max)throw Error("Enter valid nonnegative quantities or costs.");return n;}
function fields(b={}){const title=text(b.title,150),eventType=b.eventType,format=b.format;if(!title||!EVENTS.includes(eventType)||!FORMATS.includes(format))throw Error("Enter an event title, type and format.");const start=time(b.start),end=time(b.end),day=date(b.date),tz=text(b.timezone,80)||"America/New_York";try{new Intl.DateTimeFormat("en-US",{timeZone:tz}).format();}catch{throw Error("Enter a valid IANA timezone.");}if(end&&(!start||end<=start))throw Error("Enter an end time after the start time (same day).");return {title,eventType,format,date:day,start,end,timezone:tz,venue:text(b.venue,500),meetingUrl:url(text(b.meetingUrl,1000)),description:text(b.description,2500),titles:text(b.titles,1000),plannedCopies:integer(b.plannedCopies,100000),attendanceGoal:integer(b.attendanceGoal,100000),agenda:text(b.agenda,4000),promotion:text(b.promotion,3000),materialsUrl:url(text(b.materialsUrl,1000)),logistics:text(b.logistics,3000)};}
function privateFields(b){return {budgetCents:integer(b.budgetCents,100000000),expenseCents:integer(b.expenseCents,100000000),salesCents:integer(b.salesCents,100000000),unitsSold:integer(b.unitsSold,100000),attendance:integer(b.attendance,100000),notes:text(b.notes,3000)};}
function canRead(r,p,a){return Boolean(r&&(a||(p&&p.status==="Active"&&r.partnerId===p.id)));}
function view(r,a){const {privateDetails,...publicFields}=r;return a?r:publicFields;}
function tasks(){return TASKS.map(([title,owner],i)=>({id:String(i+1),title,owner,done:false,due:""}));}
function taskFields(b){const title=text(b.title,150),owner=b.owner;if(!title||!["Author","Bookseller"].includes(owner))throw Error("Enter a task and owner.");return {title,owner,due:date(b.due)};}
function canToggle(task,a){return Boolean(task&&(a||task.owner==="Bookseller"));}
function conflict(one,other){return one.id!==other.id&&one.date&&one.date===other.date&&one.timezone===other.timezone&&["Confirmed","Ready"].includes(other.status)&&(!one.start||!one.end||!other.start||!other.end||one.start<other.end&&other.start<one.end);}
module.exports={STATES,FORMATS,fields,privateFields,canRead,view,tasks,taskFields,canToggle,conflict};
