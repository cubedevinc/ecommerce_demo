# Cube configuration options: https://cube.dev/docs/config

import json
import os

from cube import config


@config('semantic_layer_sync')
def sls(ctx: dict) -> list:
    return [
      {
        "name": "Tableau Cloud Sync",
        "type": "tableau-cloud",
        "config": {
          "database": "Cube Cloud: wp-engine-demo",
          "region": "10ay",
          "site": "cube",
          "personalAccessToken": "wp-engine-demo",
          "personalAccessTokenSecret": os.environ['CUBE_SLS_TABLEAU_CLOUD_PERSONAL_ACCESS_TOKEN_SECRET']
        }
      }
    ]


# Fail closed: only the views listed here can be queried. Each one has an access policy.
GOVERNED = {'orders_transactions', 'revenue', 'pipeline'}


def view_of(member):
    # A member is "view.name", or an expression (a dict, or the same as JSON) that names its view
    if isinstance(member, str) and member.lstrip().startswith('{'):
        member = json.loads(member)
    if isinstance(member, dict):
        return member.get('cubeName') or member.get('cube_name') or 'unknown'
    return str(member).split('.')[0]


def views_in(query):
    found = set()

    def walk(filters):
        for f in filters or []:
            member = f.get('member') or f.get('dimension')
            if member:
                found.add(view_of(member))
            walk(f.get('and'))
            walk(f.get('or'))

    for key in ('measures', 'dimensions', 'segments'):
        for member in query.get(key) or []:
            found.add(view_of(member))
    for item in query.get('timeDimensions') or []:
        found.add(view_of(item.get('dimension')))
    walk(query.get('filters'))
    return found


def as_sent(member):
    # Hand a custom measure back as its original text: Python can't return its empty fields intact
    if isinstance(member, dict) and member.get('definition'):
        return member['definition']
    return member


@config('query_rewrite')
def query_rewrite(query: dict, ctx: dict) -> dict:
    blocked = views_in(query) - GOVERNED
    if blocked:
        raise Exception(f"Refused: no access policy for {', '.join(sorted(blocked))}")
    for key in ('measures', 'dimensions', 'segments'):
        if query.get(key):
            query[key] = [as_sent(member) for member in query[key]]
    return query
