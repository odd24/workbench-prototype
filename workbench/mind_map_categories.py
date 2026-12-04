"""Local gallery categories for mind maps."""

import json

from .persistence import atomic_write_json
from .security import validate_category_name


UNCATEGORIZED = '未分类'


class MindMapCategories:
    def __init__(self, path, domain):
        self.path = path
        self.domain = domain

    def _configured(self):
        try:
            configured = json.loads(self.path.read_text(encoding='utf-8'))
        except FileNotFoundError:
            configured = []
        if not isinstance(configured, list) or any(
            not isinstance(name, str) or not name or name != validate_category_name(name)
            for name in configured
        ):
            raise ValueError('思维导图分类配置无效')
        return configured

    def _with_members(self, names):
        return list(dict.fromkeys([
            *names, UNCATEGORIZED, *(item['category'] for item in self.domain.list()),
        ]))

    def list(self):
        return self._with_members(self._configured())

    def save(self, categories):
        if not isinstance(categories, list) or any(not isinstance(name, str) for name in categories):
            raise ValueError('思维导图分类格式无效')
        names = [validate_category_name(name, default='') for name in categories]
        # Keep categories which currently have members even if omitted by the caller.
        # Fail before replacing unknown or damaged configuration.
        self._configured()
        result = self._with_members(name for name in names if name)
        atomic_write_json(self.path, result)
        return result

    def rename(self, old_name, new_name):
        old_name = validate_category_name(old_name, default='')
        new_name = validate_category_name(new_name, default='')
        if not new_name:
            raise ValueError('分类名称不能为空')
        return self._move_members(old_name, new_name, rename=True)

    def delete(self, name):
        return self._move_members(validate_category_name(name, default=''), UNCATEGORIZED, rename=False)

    def _move_members(self, name, destination, *, rename):
        categories = self.list()
        if name not in categories:
            raise FileNotFoundError(name)
        if rename and name == destination:
            return {'categories': categories, 'updated_maps': 0}
        if name == UNCATEGORIZED:
            raise ValueError('“未分类”是系统默认分类，不能改名或删除')
        if rename and destination in categories:
            raise ValueError('分类名称已存在')
        changed = 0
        for item in self.domain.list():
            if item['category'] == name:
                self.domain.move_to_category(item['id'], item['revision'], destination)
                changed += 1
        updated = [
            destination if category == name else category
            for category in categories if rename or category != name
        ]
        return {'categories': self.save(updated), 'updated_maps': changed}
