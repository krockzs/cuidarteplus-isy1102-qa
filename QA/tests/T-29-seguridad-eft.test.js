const {request,login}=require('../helpers/api');
const {query}=require('../helpers/db');
const {
 suffix,createPatient,cleanPatient
}=require('../helpers/fixtures');

const {record}=require('../helpers/evidence');

const BASE='http://127.0.0.1:4444';

describe('T-29 | EFT controles adicionales',()=>{

 test('T-29.01 | NFR-SEG-1 | API exige transporte TLS',async()=>{
  const r=await fetch(BASE+'/',{
   redirect:'manual',
   signal:AbortSignal.timeout(5000)
  });

  const location=r.headers.get('location')||'';

  const redirectTLS=
   [301,302,307,308].includes(r.status)
   && location.startsWith('https://');

  record('T-29.01',{
   http:r.status,
   redireccion_tls:redirectTLS,
   http_directo_permitido:r.status===200
  });

  expect(redirectTLS).toBe(true);
 });

 test('T-29.02 | NFR-SEG-3 | Datos clinicos no persisten en claro',async()=>{
  const p=await createPatient();
  const marker='QA_CLINICO_'+suffix();

  try{
   const token=await login('medico');

   const r=await request('PUT',`/pacientes/${p.id}`,{
    token,
    body:{alergias:marker}
   });

   const q=await query(`
    SELECT
     alergias IS NOT NULL AS almacenado,
     alergias=$2 AS texto_claro
    FROM pacientes WHERE id=$1
   `,[p.id,marker]);

   const result={
    http:r.status,
    almacenado:q.rows[0]?.almacenado===true,
    texto_claro:q.rows[0]?.texto_claro===true
   };

   record('T-29.02',result);

   expect(result).toEqual({
    http:200,
    almacenado:true,
    texto_claro:false
   });

  }finally{
   await cleanPatient(p.id);
  }
 });

 test('T-29.03 | NFR-SEG-5 | Entrada con comillas conserva integridad',async()=>{
  const p=await createPatient();
  const value="Observacion sintetica: O'Higgins";

  try{
   const r=await request('PUT',`/pacientes/${p.id}`,{
    token:await login('medico'),
    body:{alergias:value}
   });

   const q=await query(`
    SELECT alergias FROM pacientes WHERE id=$1
   `,[p.id]);

   const result={
    http:r.status,
    contenido_preservado:q.rows[0]?.alergias===value
   };

   record('T-29.03',result);

   expect(result).toEqual({
    http:200,
    contenido_preservado:true
   });

  }finally{
   await cleanPatient(p.id);
  }
 });

 test('T-29.04 | NFR-SEG-5 | Identificador no numerico controlado',async()=>{
  const token=await login('admin');

  const r=await request(
   'GET','/pacientes/identificador-qa-invalido',
   {token}
  );

  record('T-29.04',{
   http:r.status,
   error_interno:r.status>=500
  });

  expect([400,404,422]).toContain(r.status);
 });

 test('T-29.05 | NFR-SEG-6 | Error no expone detalles internos de BD',async()=>{
  const r=await request(
   'GET','/pacientes/identificador-qa-invalido',
   {token:await login('admin')}
  );

  const data=JSON.stringify(r.json||{});

  const details=
   /invalid input syntax|postgresql|SQLSTATE|stack trace|relation .* does not exist/i.test(data);

  record('T-29.05',{
   http:r.status,
   detalle_interno_expuesto:details
  });

  expect(details).toBe(false);
 });

});
