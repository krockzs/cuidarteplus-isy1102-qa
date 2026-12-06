const fs=require('node:fs');
const path=require('node:path');
const {request,login}=require('../helpers/api');
const {query}=require('../helpers/db');
const {
 createExam,createPatient,cleanPatient
}=require('../helpers/fixtures');
const {record}=require('../helpers/evidence');

const BASE='http://127.0.0.1:4444';
const LIMIT=10000;

const formats=[
 ['pdf','application/pdf'],
 ['doc','application/msword'],
 ['ppt','application/vnd.ms-powerpoint'],
 ['jpg','image/jpeg'],
 ['png','image/png']
];

function fixture(ext){
 return fs.readFileSync(
  path.join(__dirname,'../fixtures/documentos',`qa.${ext}`)
 );
}

async function withExam(action){
 const p=await query(`
  SELECT p.id FROM pacientes p
  JOIN usuarios u ON u.id=p.usuario_id
  WHERE u.nombre_usuario='qa_paciente'
 `);

 expect(p.rowCount).toBe(1);

 const patientId=p.rows[0].id;
 const examId=await createExam(patientId);

 try{
  return await action(examId,patientId);
 }finally{
  await query(
   'DELETE FROM examen_medico WHERE id=$1',
   [examId]
  );
 }
}

async function upload(examId,patientId,ext,mime,token,name){
 const bytes=fixture(ext);

 const form=new FormData();

 form.set('examen_medico_id',String(examId));
 form.set('paciente_id',String(patientId));
 form.set(
  'documento',
  new Blob([bytes],{type:mime}),
  name||`qa.${ext}`
 );

 const started=performance.now();

 const response=await fetch(`${BASE}/documentos`,{
  method:'POST',
  headers:{Authorization:`Bearer ${token}`},
  body:form,
  signal:AbortSignal.timeout(20000)
 });

 const raw=await response.text();
 const elapsed=performance.now()-started;

 let body=null;
 try{body=JSON.parse(raw);}catch{}

 return {
  http:response.status,
  elapsed,
  id:body?.documento?.id,
  bytes
 };
}

async function download(id,token){
 const started=performance.now();

 const response=await fetch(`${BASE}/documentos/${id}`,{
  headers:{Authorization:`Bearer ${token}`},
  signal:AbortSignal.timeout(20000)
 });

 const bytes=Buffer.from(await response.arrayBuffer());

 return {
  http:response.status,
  elapsed:performance.now()-started,
  mime:response.headers.get('content-type')?.split(';')[0],
  bytes
 };
}

async function seed(examId,patientId,ext){
 const q=await query(`
  INSERT INTO documentos_examen
   (examen_medico_id,paciente_id,documento,nombre_archivo)
  VALUES($1,$2,$3,$4)
  RETURNING id
 `,[examId,patientId,fixture(ext),`qa.${ext}`]);

 return q.rows[0].id;
}

describe('T-27 | EFT documentos y transferencias',()=>{

 test.each(formats)(
  'RF-4.3/RF-4.4 | Medico adjunta %s',
  async(ext,mime)=>{
   await withExam(async(examId,patientId)=>{
    const r=await upload(
     examId,patientId,ext,mime,await login('medico')
    );

    const q=await query(`
     SELECT documento,nombre_archivo,paciente_id
     FROM documentos_examen
     WHERE examen_medico_id=$1
    `,[examId]);

    const saved=q.rows[0];

    const result={
     http:r.http,
     persistido:q.rowCount===1,
     contenido_integro:
      Buffer.isBuffer(saved?.documento)
      && saved.documento.equals(r.bytes),
     referencia_correcta:
      String(saved?.paciente_id)===String(patientId),
     tiempo_ms:Math.round(r.elapsed),
     cumple_tiempo:r.elapsed<=LIMIT
    };

    record(`T-27-upload-${ext}`,result);

    expect(result).toMatchObject({
     http:201,
     persistido:true,
     contenido_integro:true,
     referencia_correcta:true,
     cumple_tiempo:true
    });
   });
  },25000
 );

 test.each(formats)(
  'RF-4.2 | Paciente descarga archivo propio %s',
  async(ext,mime)=>{
   await withExam(async(examId,patientId)=>{
    const id=await seed(examId,patientId,ext);
    const r=await download(id,await login('paciente'));

    const result={
     http:r.http,
     mime_esperado:mime,
     mime_recibido:r.mime,
     contenido_integro:r.bytes.equals(fixture(ext)),
     tiempo_ms:Math.round(r.elapsed),
     cumple_tiempo:r.elapsed<=LIMIT
    };

    record(`T-27-download-${ext}`,result);

    expect(result).toMatchObject({
     http:200,
     mime_recibido:mime,
     contenido_integro:true,
     cumple_tiempo:true
    });
   });
  },25000
 );

 test('T-27.11 | Multiples documentos asociados al mismo examen',async()=>{
  await withExam(async(examId,patientId)=>{
   const token=await login('medico');

   const first=await upload(
    examId,patientId,'pdf','application/pdf',token
   );

   const second=await upload(
    examId,patientId,'png','image/png',token
   );

   const list=await request(
    'GET',`/documentos/examen/${examId}`,{token}
   );

   const q=await query(`
    SELECT COUNT(*)::int AS n
    FROM documentos_examen
    WHERE examen_medico_id=$1
   `,[examId]);

   const result={
    primera_carga:first.http,
    segunda_carga:second.http,
    listado:list.status,
    documentos_bd:q.rows[0].n,
    documentos_visibles:
     Array.isArray(list.json)?list.json.length:0
   };

   record('T-27.11',result);

   expect(result).toEqual({
    primera_carga:201,
    segunda_carga:201,
    listado:200,
    documentos_bd:2,
    documentos_visibles:2
   });
  });
 },50000);

 test('T-27.12 | RB-1 | Paciente no adjunta documentos',async()=>{
  await withExam(async(examId,patientId)=>{
   const r=await upload(
    examId,patientId,'pdf','application/pdf',
    await login('paciente')
   );

   const q=await query(`
    SELECT COUNT(*)::int AS n
    FROM documentos_examen
    WHERE examen_medico_id=$1
   `,[examId]);

   record('T-27.12',{
    http:r.http,
    documentos_creados:q.rows[0].n
   });

   expect([401,403]).toContain(r.http);
   expect(q.rows[0].n).toBe(0);
  });
 },25000);

 test('T-27.13 | RF-4.4 | Consistencia paciente-examen-documento',async()=>{
  await withExam(async(examId)=>{
   const other=await createPatient();

   try{
    const r=await upload(
     examId,other.id,'pdf','application/pdf',
     await login('medico')
    );

    const q=await query(`
     SELECT COUNT(*)::int AS n
     FROM documentos_examen
     WHERE examen_medico_id=$1
    `,[examId]);

    record('T-27.13',{
     http:r.http,
     asociaciones_incorrectas:q.rows[0].n
    });

    expect([400,403,409,422]).toContain(r.http);
    expect(q.rows[0].n).toBe(0);
   }finally{
    await cleanPatient(other.id);
   }
  });
 },25000);

 test('T-27.14 | RF-3.3 | Medico elimina logicamente documento',async()=>{
  await withExam(async(examId,patientId)=>{
   const id=await seed(examId,patientId,'pdf');
   const token=await login('medico');

   const r=await request(
    'DELETE',`/documentos/${id}`,{token}
   );

   const q=await query(
    'SELECT id FROM documentos_examen WHERE id=$1',
    [id]
   );

   const get=await request(
    'GET',`/documentos/${id}`,{token}
   );

   const result={
    http_eliminacion:r.status,
    registro_conservado:q.rowCount===1,
    http_consulta_posterior:get.status
   };

   record('T-27.14',result);

   expect([200,204]).toContain(r.status);
   expect(result.registro_conservado).toBe(true);
   expect(result.http_consulta_posterior).toBe(404);
  });
 });

});
