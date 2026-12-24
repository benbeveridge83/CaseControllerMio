# Appellate proceeding classification

This independent classification is distinct from opinion type (majority/dissent) and family-law subject tags. The first 3,200 characters of each opinion, caption and court are evaluated by the versioned SQL classifier. Confidence is heuristic, not an adjudicated procedural status. Needs review, mixed indicators and other original proceedings should be manually reviewed. Counts are opinion records, not necessarily unique dockets. A habeas appeal can be an appeal rather than an original habeas proceeding; direct appeal to a high court is distinct from petition for review and from original writs. The shared Case Search filter accepts proceeding:<type> in collections; multiple proceeding choices are ORed, other facets apply independently. To reclassify existing or newly imported rows, run the following in bounded batches as an authorized database administrator:

```sql
insert into public.mio_opinion_proceeding_tags(opinion_id,proceeding_type,classification_basis,confidence)
select o.id,c.* from public.mio_texas_opinions o
cross join lateral public.mio_classify_proceeding(o.body,o.title,o.court)c
where o.id > :lower_id and o.id <= :upper_id
on conflict(opinion_id) do nothing;
```
