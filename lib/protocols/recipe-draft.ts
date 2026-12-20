import { treatmentExample } from './starters'
import { authorize,editProtocol,type Actor,type DB } from './store'
import { validateDefinition } from './definition'

export async function recipeDraft(db:DB,actor:Actor,key:string,recipeId:string){
  await authorize(db,actor,'MANAGER')
  return editProtocol(db,actor,key,await recipeDraftCommand(db,actor.collectionId,recipeId))
}

export async function recipeDraftCommand(db:DB,collectionId:string,recipeId:string){
  const recipe=await db.treatmentDefinition.findFirstOrThrow({
    where:{id:recipeId,collectionId,active:true,archivedAt:null},
    select:{id:true,name:true,defaultRepeatCount:true,defaultRepeatIntervalDays:true,defaultFollowUpDays:true}})
  const draft=treatmentExample()
  draft.name=(recipe.name+' treatment').slice(0,160)
  const defaults:Record<string,string|number|undefined>={
    recipe:recipe.id,count:recipe.defaultRepeatCount==null?undefined:recipe.defaultRepeatCount+1,
    interval:recipe.defaultRepeatIntervalDays??undefined,follow_up:recipe.defaultFollowUpDays??undefined
  }
  for(const p of draft.parameters){
    const value=defaults[p.key]
    if(value===undefined||typeof value==='number'&&(!Number.isInteger(value)||value<(p.min??1)||value>(p.max??365))) delete p.default
    else p.default=value
  }
  return {operation:'CREATE' as const,kind:draft.kind,name:draft.name,draft:validateDefinition(draft)}
}
