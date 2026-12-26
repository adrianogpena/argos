/** Campos de uma entrada da lista (usados na lista inteira e na atualização). */
const ENTRY = `status score(format:POINT_10_DECIMAL) scoreRaw:score progress progressVolumes repeat priority private notes
      customLists advancedScores createdAt updatedAt startedAt{year month day} completedAt{year month day}
      media{
        id idMal format status(version:2) source(version:3) countryOfOrigin isAdult chapters volumes siteUrl
        title{romaji english native} synonyms description(asHtml:false) genres
        startDate{year month day} endDate{year month day}
        averageScore meanScore popularity favourites trending
        tags{id name description category rank isGeneralSpoiler isMediaSpoiler isAdult}
        staff(perPage:25){edges{role node{id name{full}}}}
        relations{edges{relationType(version:2) node{id type format title{romaji english native}}}}
        recommendations(perPage:10,sort:RATING_DESC){nodes{rating mediaRecommendation{id type format title{romaji english native}}}}
      }`;

/** Consulta GraphQL da lista do AniList, em páginas (`$c` a partir de 1, até `hasNextChunk` ser falso). */
export const ANILIST_QUERY = `query($u:String,$c:Int){
  MediaListCollection(userName:$u,type:MANGA,chunk:$c,perChunk:50){
    hasNextChunk
    lists{entries{
${ENTRY}
    }}
  }
}`;

/** Favoritos (mangás e novels) do usuário, em páginas (`$p` a partir de 1). */
export const ANILIST_FAVOURITES_QUERY =
  'query($u:String,$p:Int){User(name:$u){id favourites{manga(page:$p,perPage:25){pageInfo{hasNextPage} nodes{id}}}}}';

/** Histórico de atividades da lista (`$i` = id do usuário), do mais novo ao mais antigo, em páginas de 50. */
export const ANILIST_ACTIVITY_QUERY =
  'query($i:Int,$p:Int){Page(page:$p,perPage:50){pageInfo{hasNextPage} activities(userId:$i,type:MANGA_LIST,sort:ID_DESC){... on ListActivity{id status progress createdAt media{id}}}}}';

/** Entradas mexidas por último primeiro (`$p` a partir de 1): quem lê para ao chegar no que já tem. */
export const ANILIST_RECENT_QUERY = `query($u:String,$p:Int){
  Page(page:$p,perPage:25){pageInfo{hasNextPage} mediaList(userName:$u,type:MANGA,sort:UPDATED_TIME_DESC){
    ${ENTRY}
  }}
}`;

/** Entradas de obras escolhidas (`$m`, até 25). */
export const ANILIST_ENTRIES_QUERY = `query($u:String,$m:[Int]){
  Page(perPage:25){mediaList(userName:$u,type:MANGA,mediaId_in:$m){
    ${ENTRY}
  }}
}`;

/** Histórico depois de um instante (`$s`, em segundos), do mais novo ao mais antigo, em páginas de 50. */
export const ANILIST_ACTIVITY_SINCE_QUERY =
  'query($i:Int,$p:Int,$s:Int){Page(page:$p,perPage:50){pageInfo{hasNextPage} activities(userId:$i,type:MANGA_LIST,createdAt_greater:$s,sort:ID_DESC){... on ListActivity{id status progress createdAt media{id}}}}}';
