#include <algorithm>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>
using namespace std;
int main(){
 vector<int> ids; ifstream f("ids.txt"); int x; while(f>>x)ids.push_back(x);
 if(ids.empty()) return 1;
 vector<uint8_t> local(*max_element(ids.begin(),ids.end())+1,0);
 for(int id:ids)local[id]=1;
 auto has=[&](uint32_t id){return id<local.size()&&local[id];};
 vector<uint64_t> edges; edges.reserve(10000000);
 string line;getline(cin,line); if(line!="id,depth,cited_opinion_id,citing_opinion_id"){cerr<<line;return 2;}
 uint64_t total=0;while(getline(cin,line)){
  uint32_t a[4]={};int i=0;for(char c:line){if(c==','){if(++i>3)break;}else if(c>='0'&&c<='9')a[i]=a[i]*10+(c-'0');else if(c!='"'&&c!='\r'){cerr<<"Bad CSV";return 3;}}
  if(i!=3||!a[2]||!a[3]){cerr<<"Bad row";return 4;}
  ++total; if(a[2]!=a[3]&&(has(a[2])||has(a[3])))edges.push_back((uint64_t(a[2])<<32)|a[3]);
 }
 sort(edges.begin(),edges.end());edges.erase(unique(edges.begin(),edges.end()),edges.end());
 vector<uint32_t> incoming(local.size()),outgoing(local.size());
 ofstream e("local-edges.csv"), c("counts.csv"); uint64_t localEdges=0;
 for(uint64_t pair:edges){uint32_t cited=pair>>32,citing=pair;
  if(has(cited))incoming[cited]++;if(has(citing))outgoing[citing]++;
  if(has(cited)&&has(citing)){e<<cited<<","<<citing<<"\n";localEdges++;}
 }
 int observed=0;for(int id:ids)if(incoming[id]||outgoing[id]){c<<id<<","<<incoming[id]<<","<<outgoing[id]<<"\n";observed++;}
 cerr<<"source_rows="<<total<<" incident_unique="<<edges.size()<<" local_edges="<<localEdges<<" observed_opinions="<<observed<<"\n";
}
