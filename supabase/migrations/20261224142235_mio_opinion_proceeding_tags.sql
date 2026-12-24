create table public.mio_opinion_proceeding_tags (
 opinion_id text primary key references public.mio_texas_opinions(id) on delete cascade,
 proceeding_type text not null check (proceeding_type in ('appeal','interlocutory_appeal','restricted_appeal','direct_appeal','mandamus','habeas_corpus','petition_for_review','discretionary_review','writ_of_error','certified_question','prohibition','quo_warranto','injunction','other_original_proceeding','mixed_proceedings','needs_review')),
 classification_basis text not null,
 confidence text not null check (confidence in ('high','medium','unresolved')),
 classifier_version integer not null default 1
);
alter table public.mio_opinion_proceeding_tags enable row level security;
revoke all on public.mio_opinion_proceeding_tags from public,anon,authenticated;
grant select,insert,update,delete on public.mio_opinion_proceeding_tags to service_role;
create index mio_opinion_proceeding_tags_type_idx on public.mio_opinion_proceeding_tags(proceeding_type,opinion_id);
create function public.mio_classify_proceeding(p_body text,p_title text,p_court text)
returns table(proceeding_type text,classification_basis text,confidence text)
language plpgsql immutable security invoker set search_path='' as $fn$
declare
 h text := lower(regexp_replace(left(coalesce(p_body,''),3200),'[[:space:]]+',' ','g'));
 cap text := lower(coalesce(p_title,''));
 a boolean;
 m boolean;
 b boolean;
 orig boolean;
begin
 a := h ~ '(on appeal from|appeal from the|this (is an?|interlocutory) appeal|this appeal (is|arises|comes)|appeals? from (the|a|an)|appellant.{0,200}appellee|appeal dismissed and|on (direct|restricted|interlocutory) appeal)';
 orig := h ~ '(original proceeding|original (application|petition)|relator.{0,120}(respondent|real party)|petition for extraordinary relief)';
 m := h ~ '(on (a |the |relator.s )?(petition|application) for (a |the )?(writ of )?mandamus|mandamus (proceeding|petition) (filed|denied|granted|dismissed|conditionally)|petition for (a |the )?writ of mandamus (is |was |be )?(denied|granted|dismissed)|relator.{0,140}(filed|files|seeks|requests|petitions).{0,100}mandamus|this (original |is an original )?mandamus proceeding|original proceeding.{0,250}(writ of )?mandamus)';
 b := h ~ '(on (an? |the )?application for (a |the )?writ of habeas corpus|on (a |the )?petition for (a |the )?writ of habeas corpus|post[- ]conviction application for (a |the )?writ of habeas corpus|this (is an? |original )?habeas corpus proceeding|(?:applicant|relator).{0,140}(filed|files|seeks|requests).{0,100}(writ of )?habeas corpus|original proceeding.{0,200}habeas corpus)';
 if p_court='Texas Court of Criminal Appeals' and h ~ '\m(?:no[.]? ?)?pd-[0-9]{2,}' then return query select 'discretionary_review','CCA PD docket designation','high'; return; end if;
 if p_court='Texas Court of Criminal Appeals' and h ~ '(on (the |state.s |appellant.s |applicant.s )?petition for discretionary review|we granted.{0,90}petition for discretionary review)' then return query select 'discretionary_review','petition for discretionary review in opening','high'; return; end if;
 if p_court='Supreme Court of Texas' and h ~ '(on (a |the )?direct appeal|this (is a )?direct appeal|direct appeal (from|to this court)|appeal directly (to|from))' then return query select 'direct_appeal','Supreme Court direct appeal language','high'; return; end if;
 if p_court='Supreme Court of Texas' and h ~ '(on (a |the )?petition for review from|on petition for review|on application for writ of error|we granted.{0,100}petition for review|petition for review (is |was )?(denied|granted|dismissed))' then return query select case when h ~ 'on application for writ of error' then 'writ_of_error' else 'petition_for_review' end,'Supreme Court review language','high'; return; end if;
 if h ~ '(on (a |the )?certified question|on certification from|certified question[s]? from the|this court accepted.{0,100}certified question)' then return query select 'certified_question','certification language','high'; return; end if;
 if a and (m or b) and orig then return query select 'mixed_proceedings','appeal and original-writ indicators; review possible consolidation','medium'; return; end if;
 if a and not orig and h ~ '(on appeal from|appeal from the|this is an? (interlocutory |restricted )?appeal|appellant.{0,150}appellee)' then
   return query select case when h ~ '(this (is an? )?interlocutory appeal|on interlocutory appeal|interlocutory appeal from)' then 'interlocutory_appeal' when h ~ '(this (is a )?restricted appeal|on restricted appeal|restricted appeal from)' then 'restricted_appeal' else 'appeal' end,'appeal caption or opening (including appeals of writ rulings)','high'; return;
 end if;
 if m and b then return query select 'mixed_proceedings','mandamus and habeas opening indicators','medium'; return; end if;
 if m or (orig and h ~ '\mmandamus\M') then return query select 'mandamus','mandamus petition or original proceeding opening','high'; return; end if;
 if b or (orig and h ~ '\mhabeas corpus\M') then return query select 'habeas_corpus','habeas application or original proceeding opening','high'; return; end if;
 if p_court='Texas Court of Criminal Appeals' and cap ~ '^ex parte' and h ~ '\mwr-[0-9]' then return query select 'habeas_corpus','CCA WR docket and Ex parte caption','medium'; return; end if;
 if h ~ '(on (a |the )?(petition|application) for (a |the )?(writ of )?prohibition|original proceeding.{0,200}writ of prohibition)' then return query select 'prohibition','writ of prohibition opening','high'; return; end if;
 if h ~ '(on (a |the )?(petition|application) for (a |the )?(writ of )?quo warranto|original proceeding.{0,200}quo warranto)' then return query select 'quo_warranto','quo warranto proceeding opening','high'; return; end if;
 if orig and h ~ '(petition|application) for (a |an |the )?(writ of )?injunction' then return query select 'injunction','original injunction proceeding opening','medium'; return; end if;
 if orig then return query select 'other_original_proceeding','original proceeding; specific writ unclear','unresolved'; return; end if;
 if p_court='Supreme Court of Texas' and h ~ '(from the (.{0,60})court of (civil )?appeals|on error to the court of civil appeals)' then return query select 'petition_for_review','review of intermediate appellate court; historical route may differ','medium'; return; end if;
 if h ~ '(writ of error (to|from)|on writ of error|appeal by writ of error)' then return query select 'writ_of_error','historical writ of error language','medium'; return; end if;
 if a then return query select 'appeal','general appellate opening language','medium'; return; end if;
 if p_court='Texas Court of Criminal Appeals' and h ~ '\map-[0-9]{2,}' then return query select 'direct_appeal','CCA AP docket; verify direct appeal route','medium'; return; end if;
 return query select 'needs_review','no sufficiently specific procedural indicator in opening','unresolved';
end
$fn$;
revoke all on function public.mio_classify_proceeding(text,text,text) from public,anon,authenticated;
grant execute on function public.mio_classify_proceeding(text,text,text) to service_role;