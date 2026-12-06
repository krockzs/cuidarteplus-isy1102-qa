const fs=require('node:fs');
const path=require('node:path');

const {request,login}=require('../helpers/api');
const {query}=require('../helpers/db');
const {
 suffix,createPatient,createExam,cleanPatient,cleanUser
}=require('../helpers/fixtures');

const {record}=require('../helpers/evidence');

async function checkpoint(){
 const q=await query(
  'SELECT COALESCE(MAX(id),0) AS id FROM auditoria'
 );

 return q.rows[0].id;
}

async function verifyAudit(id,username,pattern){
 const q=await query(`
  SELECT a.accion,a.fecha_hora,u.nombre_usuario
  FROM auditoria a
  JOIN usuarios u ON u.id=a.usuario_id
  WHERE a.id>$1 AND u.nombre_usuario=$2
 `,[id,username]);

 const matched=q.rows.filter(
  row=>pattern.test(row.accion)
 );

 return {
  evento:matched.length>0,
  autor_correcto:matched.some(
   row=>row.nombre_usuario===username
  ),
  fecha_registrada:matched.some(
   row=>Boolean(row.fecha_hora)
  )
 };
}

async function withExam(action){
 const p=await createPatient();

 try{
  const exam=await createExam(p.id);
  return await action(exam,p.id);
 }finally{
  await cleanPatient(p.id);
 }
}

async function seedDocument(examId,patientId){
 const name=`qa_${suffix()}.pdf`;

 const bytes=fs.readFileSync(
  path.join(__dirname,'../fixtures/documentos/qa.pdf')
 );

 const q=await query(`
  INSERT INTO documentos_examen
   (examen_medico_id,paciente_id,documento,nombre_archivo)
  VALUES($1,$2,$3,$4)
  RETURNING id
 `,[examId,patientId,bytes,name]);

 return {
  id:q.rows[0].id,
  name,
  bytes
 };
}

const expected={
 evento:true,
 autor_correcto:true,
 fecha_registrada:true
};

describe('T-28 | RF-5.1 y NFR-SEG-6 | Auditoria',()=>{

 test('T-28.01 | Login genera evento atribuible',async()=>{
  const checkpointId=await checkpoint();

  await login('medico');

  const audit=await verifyAudit(
   checkpointId,
   'qa_medico',
   /LOGIN/i
  );

  record('T-28.01',audit);

  expect(audit).toEqual(expected);
 });

 test('T-28.02 | Registro genera auditoria',async()=>{
  const name='qa_eft_'+suffix();

  try{
   const checkpointId=await checkpoint();

   const r=await request(
    'POST','/autenticacion/registro',{
     body:{
      nombre_usuario:name,
      password:'TemporalQA!2026',
      correo:`${name}@qa.invalid`
     }
    }
   );

   const audit=await verifyAudit(
    checkpointId,name,/REGISTRO/i
   );

   record('T-28.02',{
    http:r.status,
    ...audit
   });

   expect(r.status).toBe(201);
   expect(audit).toEqual(expected);

  }finally{
   await cleanUser(name);
  }
 });

 test('T-28.03 | Creacion de examen genera auditoria',async()=>{
  const p=await createPatient();

  try{
   const token=await login('medico');

   const type=await query(
    'SELECT id FROM tipo_examen_medico LIMIT 1'
   );

   const checkpointId=await checkpoint();

   const r=await request('POST','/examenes',{
    token,
    body:{
     tipo_examen_medico_id:type.rows[0].id,
     paciente_id:p.id,
     diagnosis:'Examen QA auditoria'
    }
   });

   const audit=await verifyAudit(
    checkpointId,
    'qa_medico',
    new RegExp(`EXAMENES_CREAR:.*ID ${r.json?.id}\\b`)
   );

   record('T-28.03',{
    http:r.status,
    ...audit
   });

   expect(r.status).toBe(201);
   expect(audit).toEqual(expected);

  }finally{
   await cleanPatient(p.id);
  }
 },20000);

 test('T-28.04 | Edicion de examen genera auditoria',async()=>{
  await withExam(async exam=>{
   const token=await login('medico');
   const checkpointId=await checkpoint();

   const r=await request('PUT',`/examenes/${exam}`,{
    token,
    body:{diagnosis:'Auditoria actualizacion QA'}
   });

   const audit=await verifyAudit(
    checkpointId,
    'qa_medico',
    new RegExp(`EXAMENES_ACTUALIZAR:.*ID ${exam}\\b`)
   );

   record('T-28.04',{
    http:r.status,
    ...audit
   });

   expect(r.status).toBe(200);
   expect(audit).toEqual(expected);
  });
 },20000);

 test('T-28.05 | Eliminacion de examen genera auditoria',async()=>{
  await withExam(async exam=>{
   const token=await login('admin');
   const checkpointId=await checkpoint();

   const r=await request(
    'DELETE',`/examenes/${exam}`,{token}
   );

   const audit=await verifyAudit(
    checkpointId,
    'qa_admin',
    new RegExp(`EXAMENES_ELIMINAR:.*ID ${exam}\\b`)
   );

   record('T-28.05',{
    http:r.status,
    ...audit
   });

   expect([200,204]).toContain(r.status);
   expect(audit).toEqual(expected);
  });
 });

 test('T-28.06 | Subida de documento genera auditoria',async()=>{
  await withExam(async(exam,patient)=>{
   const token=await login('medico');
   const checkpointId=await checkpoint();

   const name=`qa_${suffix()}.pdf`;
   const form=new FormData();

   form.set('examen_medico_id',String(exam));
   form.set('paciente_id',String(patient));

   form.set(
    'documento',
    new Blob([
     fs.readFileSync(
      path.join(
       __dirname,'../fixtures/documentos/qa.pdf'
      )
     )
    ],{type:'application/pdf'}),
    name
   );

   const r=await request(
    'POST','/documentos',{token,form}
   );

   const audit=await verifyAudit(
    checkpointId,
    'qa_medico',
    new RegExp(
     `DOCUMENTOS_CREAR:.*${name.replace('.','\\.')}.*ID ${exam}\\b`
    )
   );

   record('T-28.06',{
    http:r.status,
    ...audit
   });

   expect(r.status).toBe(201);
   expect(audit).toEqual(expected);
  });
 },20000);

 test('T-28.07 | Descarga de documento genera auditoria',async()=>{
  await withExam(async(exam,patient)=>{
   const doc=await seedDocument(exam,patient);

   const token=await login('medico');
   const checkpointId=await checkpoint();

   const r=await request(
    'GET',`/documentos/${doc.id}`,{token}
   );

   const audit=await verifyAudit(
    checkpointId,
    'qa_medico',
    new RegExp(
     `(descarg|download).*(?:ID\\s+${doc.id}\\b|${doc.name.replace('.','\\.')})`,
     'i'
    )
   );

   record('T-28.07',{
    http:r.status,
    ...audit
   });

   expect(r.status).toBe(200);
   expect(audit).toEqual(expected);
  });
 });

 test('T-28.08 | Eliminacion de documento genera auditoria',async()=>{
  await withExam(async(exam,patient)=>{
   const doc=await seedDocument(exam,patient);

   const token=await login('admin');
   const checkpointId=await checkpoint();

   const r=await request(
    'DELETE',`/documentos/${doc.id}`,{token}
   );

   const audit=await verifyAudit(
    checkpointId,
    'qa_admin',
    new RegExp(`DOCUMENTOS_ELIMINAR:.*ID ${doc.id}\\b`)
   );

   record('T-28.08',{
    http:r.status,
    ...audit
   });

   expect([200,204]).toContain(r.status);
   expect(audit).toEqual(expected);
  });
 });

 test('T-28.09 | Medico no consulta auditoria global',async()=>{
  const r=await request('GET','/auditoria',{
   token:await login('medico')
  });

  record('T-28.09',{http:r.status});

  expect([401,403]).toContain(r.status);
 });

 test('T-28.10 | Credenciales no quedan expuestas en auditoria',async()=>{
  const name='qa_eft_'+suffix();
  const password='TemporalQA!'+suffix();

  try{
   const checkpointId=await checkpoint();

   const r=await request(
    'POST','/autenticacion/registro',{
     body:{
      nombre_usuario:name,
      password,
      correo:`${name}@qa.invalid`
     }
    }
   );

   expect(r.status).toBe(201);

   const q=await query(`
    SELECT COUNT(*)::int AS coincidencias
    FROM auditoria
    WHERE id>$1 AND strpos(accion,$2)>0
   `,[checkpointId,password]);

   record('T-28.10',{
    credencial_expuesta:q.rows[0].coincidencias>0
   });

   expect(q.rows[0].coincidencias).toBe(0);

  }finally{
   await cleanUser(name);
  }
 });

});
