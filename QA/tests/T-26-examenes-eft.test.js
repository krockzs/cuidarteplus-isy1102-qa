const {request,login}=require('../helpers/api');
const {query}=require('../helpers/db');
const {
 createPatient,createExam,cleanPatient
}=require('../helpers/fixtures');
const {record}=require('../helpers/evidence');

async function withExam(action){
 const patient=await createPatient();

 try{
  const id=await createExam(patient.id);
  return await action(id,patient);
 }finally{
  await cleanPatient(patient.id);
 }
}

describe('T-26 | EFT gestion clinica y rendimiento CRUD',()=>{

 test('T-26.01 | RF-3.2 | Medico modifica examen',async()=>{
  await withExam(async id=>{
   const r=await request('PUT',`/examenes/${id}`,{
    token:await login('medico'),
    body:{
     diagnosis:'Diagnostico sintetico actualizado',
     tratamiento:'Tratamiento QA',
     observaciones:'Observacion QA',
     notas:'Nota QA'
    }
   });

   const q=await query(`
    SELECT diagnosis,tratamiento,observaciones,notas
    FROM examen_medico WHERE id=$1
   `,[id]);

   const persisted=q.rows[0];

   record('T-26.01',{
    http:r.status,
    diagnostico_actualizado:
     persisted?.diagnosis==='Diagnostico sintetico actualizado',
    tratamiento_actualizado:
     persisted?.tratamiento==='Tratamiento QA'
   });

   expect(r.status).toBe(200);
   expect(persisted).toEqual({
    diagnosis:'Diagnostico sintetico actualizado',
    tratamiento:'Tratamiento QA',
    observaciones:'Observacion QA',
    notas:'Nota QA'
   });
  });
 },20000);

 test('T-26.02 | RB-1 | Paciente no modifica examenes',async()=>{
  await withExam(async id=>{
   const r=await request('PUT',`/examenes/${id}`,{
    token:await login('paciente'),
    body:{diagnosis:'Cambio no autorizado QA'}
   });

   const q=await query(
    'SELECT diagnosis FROM examen_medico WHERE id=$1',
    [id]
   );

   const unchanged=q.rows[0]?.diagnosis==='Examen sintético QA';

   record('T-26.02',{
    http:r.status,
    registro_intacto:unchanged
   });

   expect({
    denegado:[401,403].includes(r.status),
    intacto:unchanged
   }).toEqual({
    denegado:true,
    intacto:true
   });
  });
 },20000);

 test('T-26.03 | RF-3.3 | Medico puede eliminar examen',async()=>{
  await withExam(async id=>{
   const token=await login('medico');

   const r=await request('DELETE',`/examenes/${id}`,{
    token
   });

   const q=await query(
    'SELECT id FROM examen_medico WHERE id=$1',
    [id]
   );

   const visible=await request(
    'GET',`/examenes/${id}`,{token}
   );

   record('T-26.03',{
    http_eliminacion:r.status,
    registro_conservado:q.rowCount===1,
    http_consulta_posterior:visible.status
   });

   expect({
    permitido:[200,204].includes(r.status),
    conservado:q.rowCount===1,
    oculto:visible.status===404
   }).toEqual({
    permitido:true,
    conservado:true,
    oculto:true
   });
  });
 });

 test('T-26.04 | NFR-PERF-1 | Lectura de examen bajo 300 ms',async()=>{
  await withExam(async id=>{
   const r=await request('GET',`/examenes/${id}`,{
    token:await login('medico')
   });

   record('T-26.04',{
    http:r.status,
    tiempo_ms:r.elapsedMs,
    umbral_exclusivo_ms:300
   });

   expect(r.status).toBe(200);
   expect(r.elapsedMs).toBeLessThan(300);
  });
 });

 test('T-26.05 | NFR-PERF-1 | Creacion de examen bajo 300 ms',async()=>{
  const patient=await createPatient();

  try{
   const type=await query(
    'SELECT id FROM tipo_examen_medico ORDER BY id LIMIT 1'
   );

   const r=await request('POST','/examenes',{
    token:await login('medico'),
    body:{
     tipo_examen_medico_id:type.rows[0].id,
     paciente_id:patient.id,
     diagnosis:'Rendimiento QA'
    }
   });

   const q=await query(
    'SELECT id FROM examen_medico WHERE paciente_id=$1',
    [patient.id]
   );

   record('T-26.05',{
    http:r.status,
    tiempo_ms:r.elapsedMs,
    umbral_exclusivo_ms:300,
    registro_persistido:q.rowCount===1
   });

   expect(r.status).toBe(201);
   expect(q.rowCount).toBe(1);
   expect(r.elapsedMs).toBeLessThan(300);

  }finally{
   await cleanPatient(patient.id);
  }
 },20000);

 test('T-26.06 | NFR-PERF-1 | Actualizacion de examen bajo 300 ms',async()=>{
  await withExam(async id=>{
   const r=await request('PUT',`/examenes/${id}`,{
    token:await login('medico'),
    body:{diagnosis:'Rendimiento actualizado QA'}
   });

   const q=await query(
    'SELECT diagnosis FROM examen_medico WHERE id=$1',
    [id]
   );

   record('T-26.06',{
    http:r.status,
    tiempo_ms:r.elapsedMs,
    umbral_exclusivo_ms:300,
    cambio_persistido:
     q.rows[0]?.diagnosis==='Rendimiento actualizado QA'
   });

   expect(r.status).toBe(200);
   expect(q.rows[0]?.diagnosis).toBe('Rendimiento actualizado QA');
   expect(r.elapsedMs).toBeLessThan(300);
  });
 },20000);

 test('T-26.07 | NFR-PERF-1 | Eliminacion de examen bajo 300 ms',async()=>{
  await withExam(async id=>{
   const r=await request('DELETE',`/examenes/${id}`,{
    token:await login('admin')
   });

   record('T-26.07',{
    http:r.status,
    tiempo_ms:r.elapsedMs,
    umbral_exclusivo_ms:300
   });

   expect([200,204]).toContain(r.status);
   expect(r.elapsedMs).toBeLessThan(300);
  });
 });

});
