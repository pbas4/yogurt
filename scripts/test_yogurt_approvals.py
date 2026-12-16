import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
import uuid

from yogurt_approvals import approvals, exports


class ApprovalTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.vault = Path(tmp.name).resolve() / 'vault'
        (self.vault / 'Wiki').mkdir(parents=True)
        self.log = self.vault / 'Wiki/Log.md'
        self.log.write_text('# Log')
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE assistant_config(name,value);
            CREATE TABLE meetings(id,started_at,state,trashed_at);
            CREATE TABLE private_meetings(meeting_id);
            CREATE TABLE folder_meetings(folder_id,meeting_id);
            CREATE TABLE assistant_tracked(meeting_id,key,data);
            INSERT INTO meetings VALUES ('a',10000,'done',NULL),('b',20000,'done',NULL);
        """)
        self.db.executemany("INSERT INTO assistant_config VALUES (?,?)", [
            ('vault',json.dumps(str(self.vault))),
            ('access',json.dumps(dict(excluded=['secret'],until='',**{'from':''})))])
        self.aid = str(uuid.uuid4())
        self.receipt = dict(handled=True, decision='approved', approvalId=self.aid,
                            vault=str(self.vault), text='Send the agenda', at=20000,
                            sources=['a','b'], distinctFrom=[])

    def save(self, mid, record):
        self.db.execute('INSERT INTO assistant_tracked VALUES (?,?,?)',(mid,'key',json.dumps(record)))

    def test_missing_or_malformed_policy_blocks_both_readers(self):
        for value in [None, {}, {"from": "", "until": "", "excluded": "secret"},
                      {"from": "invalid", "until": "", "excluded": []}]:
            self.db.execute("DELETE FROM assistant_config WHERE name='access'")
            if value is not None:
                self.db.execute("INSERT INTO assistant_config VALUES ('access',?)", (json.dumps(value),))
            for reader in [approvals, exports]:
                with self.assertRaisesRegex(ValueError, "AI app permissions"):
                    reader(self.db, self.vault)

    def test_only_complete_explicit_approval_once(self):
        for r in [dict(handled=True),dict(decision='covered'),dict(decision='dismissed'),
                  dict(self.receipt,vault='/other')]:
            self.save('a',r)
        self.assertEqual(approvals(self.db,self.vault)['pending'],[])
        self.save('a',self.receipt)
        self.assertEqual(approvals(self.db,self.vault)['blocked'],1)
        self.save('b',self.receipt)
        items=approvals(self.db,self.vault)['pending']
        self.assertEqual([x['action'] for x in items],['Send the agenda'])
        self.log.write_text(f'%% yogurt-approval: {self.aid} %%')
        self.assertEqual(approvals(self.db,self.vault)['pending'],[])

    def test_private_or_trashed_or_excluded_source(self):
        for mid in ['a','b']:
            self.save(mid,self.receipt)
        for sql in ["INSERT INTO private_meetings VALUES ('b')",
                    "UPDATE meetings SET trashed_at=30000 WHERE id='a'",
                    "INSERT INTO folder_meetings VALUES ('secret','b')"]:
            self.db.execute('SAVEPOINT before')
            self.db.execute(sql)
            self.assertEqual(approvals(self.db,self.vault),dict(pending=[],blocked=1))
            self.db.execute('ROLLBACK TO before')

    def test_exports(self):
        folder=self.vault.parent/'MEETINGS'
        folder.mkdir()
        self.db.execute("INSERT INTO private_meetings VALUES ('b')")
        for mid in ['a','b','missing']:
            (folder/(mid+'.md')).write_text(f'---\nyogurt-id: {mid}\n---\nTest')
        self.assertEqual([e['meeting'] for e in exports(self.db,self.vault)['eligible']],['a'])
