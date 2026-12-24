-- Tailored family-law matter categories. Candidates require family-specific context.
-- Text matching cannot certify the actual pleading or relief sought.
create or replace function public.mio_family_case_tag_query(tag text) returns tsquery language sql immutable set search_path='' as $$
select case tag
 when 'divorce' then websearch_to_tsquery('english','"petition for divorce" OR "decree of divorce" OR "dissolution of marriage" OR "suit for divorce"')
 when 'original_sapcr' then websearch_to_tsquery('english','"original suit affecting the parent-child relationship" OR "original SAPCR" OR "original petition in a suit affecting the parent-child relationship" OR "original petition affecting the parent-child relationship" OR "original petition in suit affecting the parent-child relationship" OR "original petition in SAPCR"')
 when 'modification' then websearch_to_tsquery('english','"petition to modify" OR "suit to modify" OR "motion to modify" OR "modification of conservatorship" OR "modification of child support" OR "modification of the parent-child relationship"') && websearch_to_tsquery('english','"family code" OR conservatorship OR "child support" OR "parental rights" OR "parent-child relationship" OR SAPCR OR "possession of the child"')
 when 'enforcement' then websearch_to_tsquery('english','"motion for enforcement" OR "motion to enforce" OR "petition for enforcement" OR "child support arrearage" OR "enforcement of child support"') && websearch_to_tsquery('english','"family code" OR "child support" OR "parent-child relationship" OR conservatorship OR "possession order" OR "divorce decree" OR "decree of divorce" OR "possession of the child"')
 when 'protective_order' then websearch_to_tsquery('english','"protective order"') && websearch_to_tsquery('english','"family violence" OR "dating violence" OR "family code"')
 when 'dfps' then websearch_to_tsquery('english','"department of family and protective services" OR "child protective services" OR "department of protective and regulatory services"')
 when 'habeas_child_possession' then websearch_to_tsquery('english','"habeas corpus"') && websearch_to_tsquery('english','"return of the child" OR "right to possession of the child" OR "right to possession of a child" OR "bring the child" OR "return the child" OR "possession of the child" OR "possession of a child" OR "157.371" OR "157.372" OR "157.373" OR "157.374"') && websearch_to_tsquery('english','"family code" OR conservatorship OR custody OR "parent-child relationship" OR child')
 when 'habeas_enforcement' then websearch_to_tsquery('english','"habeas corpus"') && websearch_to_tsquery('english','contempt OR confinement OR commitment OR incarceration') && websearch_to_tsquery('english','"child support" OR "possession order" OR "family code" OR "divorce decree" OR "decree of divorce" OR "child possession" OR "parent-child relationship" OR "spousal maintenance"')
 end;
$$;
create or replace function public.mio_family_case_tags(v tsvector) returns text[] language sql immutable set search_path='' as $$
 select array(select t from unnest(array['divorce','original_sapcr','modification','enforcement','protective_order','dfps','habeas_child_possession','habeas_enforcement']) t where v @@ public.mio_family_case_tag_query(t))
$$;
