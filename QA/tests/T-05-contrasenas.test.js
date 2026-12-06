const {request}=require('../helpers/api');
const {query}=require('../helpers/db');
const {suffix,cleanUser}=require('../helpers/fixtures');
const {record}=require('../helpers/evidence');

test('T-05 | NFR-SEG-2 | Almacenamiento mediante bcrypt',async()=>{
 const name='qa_eft_'+suffix();
 const plain='ContrasenaSinteticaQA!2026';

 try{
  const r=await request('POST','/autenticacion/registro',{
   body:{
    nombre_usuario:name,
    password:plain,
    correo:`${name}@qa.invalid`
   }
  });

  const s=await query(`
   SELECT
    contrasena=$2 AS igual,
    contrasena ~ '^\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}$' AS bcrypt
   FROM usuarios WHERE nombre_usuario=$1
  `,[name,plain]);

  const result={
   http:r.status,
   cuenta_persistida:s.rowCount===1,
   contrasena_coincide_texto_claro:s.rows[0]?.igual===true,
   formato_bcrypt:s.rows[0]?.bcrypt===true
  };

  record('T-05',result);

  expect(result).toEqual({
   http:201,
   cuenta_persistida:true,
   contrasena_coincide_texto_claro:false,
   formato_bcrypt:true
  });

 }finally{
  await cleanUser(name);
 }
});
