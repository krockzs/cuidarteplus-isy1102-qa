const {request,login}=require('../helpers/api');
const {query}=require('../helpers/db');
const {suffix,cleanUser}=require('../helpers/fixtures');
const {record}=require('../helpers/evidence');

async function register(password){
 const name='qa_eft_'+suffix();

 try{
  const r=await request('POST','/autenticacion/registro',{
   body:{
    nombre_usuario:name,
    password,
    correo:`${name}@qa.invalid`
   }
  });

  const q=await query(
   'SELECT id FROM usuarios WHERE nombre_usuario=$1',
   [name]
  );

  return {
   http:r.status,
   persistido:q.rowCount===1
  };
 }finally{
  await cleanUser(name);
 }
}

describe('T-24 | EFT autenticacion y sesiones',()=>{

 test.each([
  ['longitud inferior a 12','Qa!12345678'],
  ['sin mayusculas','qa!123456789'],
  ['sin minusculas','QA!123456789'],
  ['sin numeros','Qa!abcdefghI'],
  ['sin simbolos','Qa1234567890']
 ])('Politica de contrasenas: %s',async(description,password)=>{
  const result=await register(password);

  record('T-24-'+description.replaceAll(' ','-'),result);

  expect({
   rechazado:[400,422].includes(result.http),
   persistido:result.persistido
  }).toEqual({
   rechazado:true,
   persistido:false
  });
 });

 test('T-24.06 | Contrasena valida de exactamente 12 caracteres',async()=>{
  const result=await register('Qa!123456789');

  expect(result).toEqual({
   http:201,
   persistido:true
  });
 });

 test('T-24.07 | RF-1.1 y NFR-SEG-9 | JWT con vigencia definida',async()=>{
  const token=await login('admin');

  const parts=token.split('.');
  expect(parts).toHaveLength(3);

  const payload=JSON.parse(
   Buffer.from(parts[1],'base64url').toString('utf8')
  );

  expect(Number.isInteger(payload.iat)).toBe(true);
  expect(Number.isInteger(payload.exp)).toBe(true);
  expect(payload.exp).toBeGreaterThan(payload.iat);
  expect(payload.exp).toBeGreaterThan(
   Math.floor(Date.now()/1000)
  );

  record('T-24.07',{
   formato_jwt:true,
   vigencia_segundos:payload.exp-payload.iat
  });
 });

 test('T-24.08 | RF-1.2 | Logout y revocacion del token',async()=>{
  const token=await login('admin');

  const before=await request('GET','/usuarios',{token});
  expect(before.status).toBe(200);

  const logout=await request(
   'POST','/autenticacion/logout',{token}
  );

  const after=await request('GET','/usuarios',{token});

  record('T-24.08',{
   acceso_previo:before.status,
   cierre_sesion:logout.status,
   acceso_posterior:after.status,
   token_revocado:[401,403].includes(after.status)
  });

  expect({
   cierre_correcto:[200,204].includes(logout.status),
   token_revocado:[401,403].includes(after.status)
  }).toEqual({
   cierre_correcto:true,
   token_revocado:true
  });
 });

 test('T-24.09 | bcrypt debe utilizar sales independientes',async()=>{
  const names=['qa_eft_'+suffix(),'qa_eft_'+suffix()];
  const password='ContrasenaSinteticaQA!2026';

  try{
   for(const name of names){
    const r=await request('POST','/autenticacion/registro',{
     body:{
      nombre_usuario:name,
      password,
      correo:`${name}@qa.invalid`
     }
    });

    expect(r.status).toBe(201);
   }

   const q=await query(`
    SELECT
     COUNT(*)::int AS cuentas,
     COUNT(DISTINCT contrasena)::int AS valores_distintos
    FROM usuarios
    WHERE nombre_usuario=ANY($1::text[])
   `,[names]);

   record('T-24.09',q.rows[0]);

   expect(q.rows[0]).toEqual({
    cuentas:2,
    valores_distintos:2
   });

  }finally{
   for(const name of names) await cleanUser(name);
  }
 });

});
