import { Prisma } from '@prisma/client'
import { waterMl, waterUnits } from './recipe-scaling'
export type ComparableRecipe={id:string;applicationMethod:string;waterVolume:string|null;waterVolumeUnit:string|null;safetyNotes:string|null;seasonalNotes:string|null;dilutionInstructions?:string|null;frequencyNotes?:string|null;notes?:string|null;products:{productId:string;amount:string|null;unit:string|null;notes?:string|null}[]}
/** No conversion between mass and volume; bare spoons/drops remain ambiguous. */
const units:Record<string,{dimension:string;factor:string}>={G:{dimension:'mass_g',factor:'1'},MG:{dimension:'mass_g',factor:'0.001'},OZ_MASS:{dimension:'mass_g',factor:'28.349523125'},ML:{dimension:'volume_ml',factor:'1'},L:{dimension:'volume_ml',factor:'1000'},US_FL_OZ:{dimension:'volume_ml',factor:'29.5735295625'}}
export function compareRecipes(a:ComparableRecipe,b:ComparableRecipe,tolerance=0) {
  const differences:string[]=[],normalized:{recipeId:string;ingredients:{productId:string;dimension:string;perLiter:string}[]}[]=[]
  let incomplete=false,ambiguous=false
  for(const recipe of [a,b]) {
    const water=Number(recipe.waterVolume),unit=recipe.waterVolumeUnit?.toUpperCase()
    if(!recipe.products.length||!Number.isFinite(water)||water<=0||!unit||(waterUnits as readonly string[]).includes(unit)===false){incomplete=true;differences.push(`${recipe.id}: reference water or ingredients incomplete`);continue}
    const ingredients=[]
    for(const p of recipe.products) {
      const amount=Number(p.amount),u=p.unit?units[p.unit.toUpperCase()]:null
      if(!Number.isFinite(amount)||amount<=0){incomplete=true;differences.push(`${recipe.id}: missing quantity`);continue}
      if(!u){ambiguous=true;differences.push(`${recipe.id}: unsupported or ambiguous ingredient unit`);continue}
      ingredients.push({productId:p.productId,dimension:u.dimension,perLiter:new Prisma.Decimal(amount).mul(u.factor).mul(1000).div(waterMl({amount:water,unit:unit as typeof waterUnits[number]})).toString()})
    }
    normalized.push({recipeId:recipe.id,ingredients:ingredients.sort((x,y)=>x.productId.localeCompare(y.productId))})
  }
  let classification:'IDENTICAL'|'EQUIVALENT'|'NEAR'|'DIFFERENT'|'INCOMPLETE'|'AMBIGUOUS'='EQUIVALENT'
  if(incomplete)classification='INCOMPLETE'
  else if(ambiguous)classification='AMBIGUOUS'
  else {
    const [x,y]=normalized.map(n=>n.ingredients)
    let near=true,exact=true
    if(a.applicationMethod!==b.applicationMethod){differences.push('application_method');near=false}
    if(a.safetyNotes!==b.safetyNotes||a.seasonalNotes!==b.seasonalNotes){differences.push('restrictions_or_seasonal_guidance');near=false}
    if((a.dilutionInstructions??null)!==(b.dilutionInstructions??null)||(a.frequencyNotes??null)!==(b.frequencyNotes??null)||(a.notes??null)!==(b.notes??null)||JSON.stringify(a.products.map(p=>[p.productId,p.notes??null]).sort())!==JSON.stringify(b.products.map(p=>[p.productId,p.notes??null]).sort())){differences.push('instructions_or_guidance');near=false}
    if(x.length!==y.length||x.some((v,i)=>v.productId!==y[i]?.productId||v.dimension!==y[i]?.dimension)){differences.push('product_identity_or_dimension');near=false;exact=false}
    else for(let i=0;i<x.length;i++) {
      const left=new Prisma.Decimal(x[i].perLiter),right=new Prisma.Decimal(y[i].perLiter)
      if(!left.equals(right)){exact=false;differences.push(`concentration:${x[i].productId}`);if(left.minus(right).abs().div(Prisma.Decimal.max(left,right)).mul(100).greaterThan(tolerance))near=false}
    }
    classification=near?(exact?(JSON.stringify(a.products.map(p=>[p.productId,p.amount,p.unit]))===JSON.stringify(b.products.map(p=>[p.productId,p.amount,p.unit]))&&a.waterVolume===b.waterVolume&&a.waterVolumeUnit===b.waterVolumeUnit?'IDENTICAL':'EQUIVALENT'):'NEAR'):'DIFFERENT'
  }
  return {sourceId:a.id,destinationId:b.id,classification,differences,normalized,labelVerified:false as const,nearTolerancePercent:tolerance}
}
