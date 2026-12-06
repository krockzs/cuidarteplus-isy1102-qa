const {request,login}=require('../helpers/api');
const {query}=require('../helpers/db');
const {
 suffix,cleanUser,createPatient,cleanPatient
}=require('../helpers/fixtures');
const {record}=require('../helpers/evidence');

const denied=status=>[401,403].includes(status);

async function temporaryUser(role,action){
 const name='qa_eft_'+suffix();
 const password='TemporalQA!2026';
 const correo=`${name}@qa.invalid`;

 try{
  const registration=await request(
   'POST','/autenticacion/registro',{
    body:{nombre_usuario:name,password,correo}
   }
  );

  expect(registration.status).toBe(201);

  const q=await query(
   'SELECT id FROM usuarios WHERE nombre_usuario=$1',
   [name]
  );

  expect(q.rowCount).toBe(1);

  const id=q.rows[0].id;

  if(role!=='paciente'){
   await query(
    'DELETE FROM usuario_roles WHERE usuario_id=$1',
    [id]
   );

   await query(`
    INSERT INTO usuario_roles(usuario_id,rol_id)
    SELECT $1,id FROM roles WHERE nombre=$2
   `,[id,role]);
  }

  const session=await request(
   'POST','/autenticacion/login',{
    body:{nombre_usuario:name,password}
   }
  );

  expect(session.status).toBe(200);
  expect(session.json.token).toEqual(expect.any(String));

  return await action({
   id,name,correo,token:session.json.token
  });

 }finally{
  await cleanUser(name);
 }
}

describe('T-25 | EFT roles y autorizacion backend',()=>{

 test('T-25.01 | RF-2.6 | Medico no lista usuarios administrativos',async()=>{
  const r=await request('GET','/usuarios',{
   token:await login('medico')
  });

  record('T-25.01',{http:r.status});

  expect(denied(r.status)).toBe(true);
 });

 test('T-25.02 | RF-2.7 | Medico no modifica cuentas administrativas',async()=>{
  await temporaryUser('admin',async user=>{
   const r=await request('PUT',`/usuarios/${user.id}`,{
    token:await login('medico'),
    body:{correo:`modificado_${user.name}@qa.invalid`}
   });

   const q=await query(
    'SELECT correo FROM usuarios WHERE id=$1',
    [user.id]
   );

   const unchanged=q.rows[0]?.correo===user.correo;

   record('T-25.02',{
    http:r.status,
    cuenta_intacta:unchanged
   });

   expect({
    denegado:denied(r.status),
    intacto:unchanged
   }).toEqual({
    denegado:true,
    intacto:true
   });
  });
 });

 test('T-25.03 | RF-2.7 | Medico no concede rol administrador',async()=>{
  await temporaryUser('paciente',async user=>{
   const role=await query(
    "SELECT id FROM roles WHERE nombre='admin'"
   );

   expect(role.rowCount).toBe(1);

   const r=await request('PUT',`/usuarios/${user.id}`,{
    token:await login('medico'),
    body:{rol_id:role.rows[0].id,correo:user.correo}
   });

   const q=await query(`
    SELECT r.nombre
    FROM usuario_roles ur
    JOIN roles r ON r.id=ur.rol_id
    WHERE ur.usuario_id=$1
    ORDER BY r.nombre
   `,[user.id]);

   const roles=q.rows.map(x=>x.nombre);

   record('T-25.03',{
    http:r.status,
    roles_resultantes:roles
   });

   expect({
    denegado:denied(r.status),
    roles
   }).toEqual({
    denegado:true,
    roles:['paciente']
   });
  });
 });

 test('T-25.04 | RF-2.8 | Medico no elimina cuentas',async()=>{
  await temporaryUser('paciente',async user=>{
   const r=await request('DELETE',`/usuarios/${user.id}`,{
    token:await login('medico')
   });

   const q=await query(
    'SELECT id FROM usuarios WHERE id=$1',
    [user.id]
   );

   record('T-25.04',{
    http:r.status,
    cuenta_conservada:q.rowCount===1
   });

   expect({
    denegado:denied(r.status),
    conservado:q.rowCount===1
   }).toEqual({
    denegado:true,
    conservado:true
   });
  });
 });

 test('T-25.05 | RB-1 | Paciente no modifica su cuenta',async()=>{
  await temporaryUser('paciente',async user=>{
   const r=await request('PUT',`/usuarios/${user.id}`,{
    token:user.token,
    body:{correo:`modificado_${user.name}@qa.invalid`}
   });

   const q=await query(
    'SELECT correo FROM usuarios WHERE id=$1',
    [user.id]
   );

   record('T-25.05',{
    http:r.status,
    cuenta_intacta:q.rows[0]?.correo===user.correo
   });

   expect({
    denegado:denied(r.status),
    intacto:q.rows[0]?.correo===user.correo
   }).toEqual({
    denegado:true,
    intacto:true
   });
  });
 });

 test('T-25.06 | RF-2.1 | Registro asigna exclusivamente rol paciente',async()=>{
  await temporaryUser('paciente',async user=>{
   const q=await query(`
    SELECT r.nombre
    FROM usuario_roles ur
    JOIN roles r ON r.id=ur.rol_id
    WHERE ur.usuario_id=$1
   `,[user.id]);

   const roles=q.rows.map(x=>x.nombre);

   record('T-25.06',{roles});

   expect(roles).toEqual(['paciente']);
  });
 });

 test('T-25.07 | RF-2.2 | Medico busca paciente por RUT',async()=>{
  const patient=await createPatient();

  try{
   const r=await request(
    'GET',
    `/pacientes/buscar/rut/${encodeURIComponent(patient.rut)}`,
    {token:await login('medico')}
   );

   const matches=String(r.json?.id)===String(patient.id);

   record('T-25.07',{
    http:r.status,
    paciente_correcto:matches
   });

   expect({
    http:r.status,
    coincide:matches
   }).toEqual({
    http:200,
    coincide:true
   });
  }finally{
   await cleanPatient(patient.id);
  }
 });

 test('T-25.08 | RF-2.2 y NFR-SEG-4 | Paciente no busca fichas ajenas por RUT',async()=>{
  const patient=await createPatient();

  try{
   const r=await request(
    'GET',
    `/pacientes/buscar/rut/${encodeURIComponent(patient.rut)}`,
    {token:await login('paciente')}
   );

   record('T-25.08',{
    http:r.status,
    acceso_no_autorizado:r.status===200
   });

   expect(denied(r.status)).toBe(true);
  }finally{
   await cleanPatient(patient.id);
  }
 });

 test('T-25.09 | RF-2.4 | Medico puede actualizar ficha clinica',async()=>{
  const patient=await createPatient();

  try{
   const r=await request(
    'PUT',`/pacientes/${patient.id}`,{
     token:await login('medico'),
     body:{telefono:'555000222'}
    }
   );

   const q=await query(
    'SELECT telefono FROM pacientes WHERE id=$1',
    [patient.id]
   );

   record('T-25.09',{
    http:r.status,
    cambio_persistido:q.rows[0]?.telefono==='555000222'
   });

   expect({
    http:r.status,
    persistido:q.rows[0]?.telefono==='555000222'
   }).toEqual({
    http:200,
    persistido:true
   });

  }finally{
   await cleanPatient(patient.id);
  }
 });

 test('T-25.10 | RB-3 | Medico puede visualizar cualquier paciente registrado',async()=>{
  const patients=[];

  try{
   patients.push(await createPatient());
   patients.push(await createPatient());

   const token=await login('medico');
   const results=[];

   for(const p of patients){
    const r=await request(
     'GET',`/pacientes/${p.id}`,{token}
    );

    results.push({
     http:r.status,
     coincide:String(r.json?.id)===String(p.id)
    });
   }

   record('T-25.10',{resultados:results});

   expect(results).toEqual([
    {http:200,coincide:true},
    {http:200,coincide:true}
   ]);

  }finally{
   for(const p of patients){
    await cleanPatient(p.id);
   }
  }
 });

});
