"""Optional gallery write conditions shared by the two map repositories."""

from .security import validate_category_name
from .write_coordinator import RevisionConflict


class MapCategoryChanged(RevisionConflict):
    """The selected name is no longer present in this map type's catalogue."""


def check_map_category(payload, categories):
    required = payload.get('require_existing_category', False)
    if type(required) is not bool:
        raise ValueError('分类存在条件须为布尔值')
    if not required:
        return
    name = payload.get('category')
    if not isinstance(name, str) or name != validate_category_name(name):
        raise ValueError('请指定完整的目标分类名称')
    name.encode('utf-8')
    if categories is None:
        raise ValueError('无法核对目标分类目录')
    # The system default can be absent in an otherwise empty concept map catalogue.
    if name not in categories() and name != '未分类':
        raise MapCategoryChanged('目标分类已变化，请刷新目录并重新选择分类')
