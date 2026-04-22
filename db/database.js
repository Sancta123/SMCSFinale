// db/database.js
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const db = {
  users: [],
  messages: [],
  offlineQueue: [],
  missions: [],
  sosAlerts: [],
  notifications: [],
  resetTokens: [],
};

function seed() {
  const users = [
    { id:'u1', name:'Sgt. James Carter',       username:'soldier1',   email:'soldier1@smcs.mil',   role:'soldier',   unit:'Alpha Squad',   avatar:'JC', bio:'Serving since 2018. Alpha Squad point man.', phone:'+1-555-0101', status:'online'  },
    { id:'u2', name:'Lt. Sarah Mitchell',       username:'soldier2',   email:'soldier2@smcs.mil',   role:'soldier',   unit:'Bravo Squad',   avatar:'SM', bio:'Combat medic. Bravo Squad.', phone:'+1-555-0102', status:'offline' },
    { id:'u3', name:'Col. David Harris',        username:'commander1', email:'commander1@smcs.mil', role:'commander', unit:'Command HQ',    avatar:'DH', bio:'Commanding Officer, 20 years of service.', phone:'+1-555-0201', status:'online'  },
    { id:'u4', name:'Maj. Linda Torres',        username:'commander2', email:'commander2@smcs.mil', role:'commander', unit:'Field Command',  avatar:'LT', bio:'Field Commander. Specialises in logistics.', phone:'+1-555-0202', status:'offline' },
    { id:'u5', name:'Emily Carter',             username:'family1',    email:'emily@example.com',   role:'family',    unit:'',              avatar:'EC', bio:'Wife of Sgt. James Carter.', phone:'+1-555-0301', status:'online'  },
    { id:'u6', name:'Michael Mitchell',         username:'family2',    email:'michael@example.com', role:'family',    unit:'',              avatar:'MM', bio:'Husband of Lt. Sarah Mitchell.', phone:'+1-555-0302', status:'offline' },
    { id:'u7', name:'System Administrator',     username:'admin',      email:'admin@smcs.mil',      role:'admin',     unit:'HQ',            avatar:'SA', bio:'Platform administrator.', phone:'+1-555-0001', status:'online'  },
  ];
  users.forEach(u => db.users.push({
    ...u,
    password: bcrypt.hashSync('password123', 10),
    settings: { theme:'light', notifications:true, sounds:true, language:'en' },
    createdAt: new Date(Date.now() - Math.random()*86400000*30).toISOString(),
  }));

  db.missions = [
    { id:'m1', title:'Operation Desert Shield', status:'active',    priority:'high',   location:'Northern Sector',  description:'Secure the northern perimeter. Report any movement.', createdBy:'u3', createdByName:'Col. David Harris', createdAt:new Date(Date.now()-86400000).toISOString(), updates:[
      { id:uuidv4(), text:'Units deployed at 0600. Perimeter established.', by:'Col. David Harris', at:new Date(Date.now()-80000000).toISOString() },
      { id:uuidv4(), text:'Checkpoint Alpha secured. No enemy contact reported.', by:'Sgt. James Carter', at:new Date(Date.now()-40000000).toISOString() },
    ]},
    { id:'m2', title:'Supply Route Bravo',      status:'pending',   priority:'medium', location:'Eastern Corridor', description:'Escort supply convoy through eastern corridor safely.', createdBy:'u3', createdByName:'Col. David Harris', createdAt:new Date(Date.now()-3600000).toISOString(), updates:[] },
    { id:'m3', title:'Recon Mission Echo',      status:'completed', priority:'low',    location:'Southern Hills',   description:'Reconnaissance of southern hills completed.', createdBy:'u4', createdByName:'Maj. Linda Torres', createdAt:new Date(Date.now()-172800000).toISOString(), updates:[
      { id:uuidv4(), text:'Mission completed. All units accounted for.', by:'Maj. Linda Torres', at:new Date(Date.now()-100000000).toISOString() },
    ]},
  ];

  db.messages = [
    { id:uuidv4(), from:'u1', to:'u5', text:'Hi Emily, everything is fine here. Stay safe back home.', timestamp:new Date(Date.now()-7200000).toISOString(), read:true },
    { id:uuidv4(), from:'u5', to:'u1', text:'Miss you James! The kids are asking about you ❤️', timestamp:new Date(Date.now()-6000000).toISOString(), read:true },
    { id:uuidv4(), from:'u3', to:'u1', text:'Sgt. Carter, report your position at 1800 hours.', timestamp:new Date(Date.now()-3600000).toISOString(), read:false },
    { id:uuidv4(), from:'u1', to:'u3', text:'Understood, Colonel. Position confirmed at Grid 447.', timestamp:new Date(Date.now()-3000000).toISOString(), read:true },
  ];
}

seed();
module.exports = db;
